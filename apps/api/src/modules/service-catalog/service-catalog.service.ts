import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ConfigLifecycle, ErrorReasonCode, ServiceCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

export const BUILTIN_SERVICE_CODES = [
  ServiceCode.DELIVERY,
  ServiceCode.CLEANING,
  ServiceCode.DINING,
  ServiceCode.REPAIR,
  ServiceCode.QUESTION,
  ServiceCode.GUEST_SERVICE,
] as const;

export interface ServiceRules {
  required_params: Array<{
    key: string;
    label: string;
    type: "string" | "number" | "enum" | "boolean";
    options?: string[];
    unit?: string;
  }>;
  confirm_strategy: "none" | "guest_confirm" | "staff_confirm";
  business_hours?: { timezone: string; windows: Array<{ dow: number[]; start: string; end: string }> };
  sla?: { accept_minutes: number; complete_minutes: number };
  notification_template?: { title: string; body: string };
}

@Injectable()
export class ServiceCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  async upsertItem(actor: AuthPrincipal, input: {
    hotel_id: string;
    branch_id?: string | null;
    code: string;
    display_name: string;
    department_id?: string | null;
    rules: ServiceRules;
  }) {
    this.assertManage(actor);
    if (!BUILTIN_SERVICE_CODES.includes(input.code as (typeof BUILTIN_SERVICE_CODES)[number])) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "Unknown service code");
    }
    this.validateRules(input.rules);
    const hotel = await this.requireHotel(input.hotel_id);

    const existing = await this.prisma.serviceItem.findFirst({
      where: {
        hotelId: input.hotel_id,
        code: input.code,
        branchId: input.branch_id ?? null,
        status: { in: [ConfigLifecycle.DRAFT, ConfigLifecycle.PUBLISHED] },
      },
      orderBy: { createdAt: "desc" },
    });

    if (existing && existing.status === ConfigLifecycle.PUBLISHED) {
      // Create a new draft revision rather than mutating published in place.
      const draft = await this.prisma.serviceItem.create({
        data: {
          hotelOwnerId: hotel.hotelOwnerId,
          hotelId: hotel.id,
          branchId: input.branch_id ?? null,
          code: input.code,
          displayName: input.display_name,
          departmentId: input.department_id ?? null,
          rules: input.rules as unknown as Prisma.InputJsonValue,
          status: ConfigLifecycle.DRAFT,
        },
      });
      return this.toDto(draft);
    }

    if (existing) {
      const updated = await this.prisma.serviceItem.update({
        where: { id: existing.id },
        data: {
          displayName: input.display_name,
          departmentId: input.department_id ?? null,
          rules: input.rules as unknown as Prisma.InputJsonValue,
        },
      });
      return this.toDto(updated);
    }

    const created = await this.prisma.serviceItem.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        branchId: input.branch_id ?? null,
        code: input.code,
        displayName: input.display_name,
        departmentId: input.department_id ?? null,
        rules: input.rules as unknown as Prisma.InputJsonValue,
        status: ConfigLifecycle.DRAFT,
      },
    });
    return this.toDto(created);
  }

  async publish(actor: AuthPrincipal, id: string) {
    this.assertManage(actor);
    const item = await this.prisma.serviceItem.findUnique({ where: { id } });
    if (!item) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Service item not found");
    if (item.status !== ConfigLifecycle.DRAFT) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Only draft can publish");
    }
    if (!item.departmentId) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "department_id required before publish",
      );
    }
    const dept = await this.prisma.department.findUnique({ where: { id: item.departmentId } });
    if (!dept || dept.status !== AccountStatusActive()) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "Fulfillment department unavailable",
      );
    }
    this.validateRules((item.rules ?? {}) as unknown as ServiceRules);

    await this.prisma.serviceItem.updateMany({
      where: {
        hotelId: item.hotelId,
        code: item.code,
        branchId: item.branchId,
        status: ConfigLifecycle.PUBLISHED,
      },
      data: { status: ConfigLifecycle.DISABLED },
    });

    const published = await this.prisma.serviceItem.update({
      where: { id },
      data: { status: ConfigLifecycle.PUBLISHED },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: item.hotelOwnerId,
      hotelId: item.hotelId,
      branchId: item.branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "ServiceItem",
      targetId: id,
      afterSummary: { code: item.code, status: ConfigLifecycle.PUBLISHED },
    });

    return this.toDto(published);
  }

  async disable(actor: AuthPrincipal, id: string) {
    this.assertManage(actor);
    const item = await this.prisma.serviceItem.findUnique({ where: { id } });
    if (!item) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Service item not found");
    // Disable only affects new tasks — historical tasks keep snapshot.
    const updated = await this.prisma.serviceItem.update({
      where: { id },
      data: { status: ConfigLifecycle.DISABLED },
    });
    return this.toDto(updated);
  }

  async listPublished(hotelId: string) {
    const rows = await this.prisma.serviceItem.findMany({
      where: { hotelId, status: ConfigLifecycle.PUBLISHED },
      orderBy: { code: "asc" },
    });
    return { items: rows.map((row) => this.toDto(row)) };
  }

  /** AI / task creation: validate params against published schema. */
  validateParamsAgainstItem(
    rules: ServiceRules,
    params: Record<string, unknown>,
  ): { ok: true } | { ok: false; missing: string[] } {
    const missing: string[] = [];
    for (const field of rules.required_params ?? []) {
      const value = params[field.key];
      if (value === undefined || value === null || value === "") {
        missing.push(field.key);
      }
    }
    return missing.length ? { ok: false, missing } : { ok: true };
  }

  async getPublishedSnapshot(hotelId: string, code: string) {
    const item = await this.prisma.serviceItem.findFirst({
      where: { hotelId, code, status: ConfigLifecycle.PUBLISHED },
      orderBy: { updatedAt: "desc" },
    });
    if (!item) return null;
    return {
      service_item_id: item.id,
      code: item.code,
      display_name: item.displayName,
      department_id: item.departmentId,
      rules: item.rules,
      // Immutable snapshot for task creation
      snapshot: {
        service_item_id: item.id,
        code: item.code,
        display_name: item.displayName,
        department_id: item.departmentId,
        rules: item.rules,
        captured_at: new Date().toISOString(),
      },
    };
  }

  /**
   * 为酒店补齐并发布内置服务（送物/清扫/餐饮/报修/咨询）。
   * 新注册酒店常无目录，对客建单前可自动调用。
   */
  async ensurePublishedBuiltins(hotelId: string, preferredBranchId?: string | null) {
    const hotel = await this.requireHotel(hotelId);
    const branch =
      (preferredBranchId
        ? await this.prisma.hotelBranch.findFirst({
            where: { id: preferredBranchId, hotelId },
          })
        : null) ??
      (await this.prisma.hotelBranch.findFirst({
        where: { hotelId, status: "active" },
        orderBy: { createdAt: "asc" },
      })) ??
      (await this.prisma.hotelBranch.findFirst({
        where: { hotelId },
        orderBy: { createdAt: "asc" },
      }));
    if (!branch) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "酒店尚未创建门店，无法发布服务目录",
      );
    }

    let dept = await this.prisma.department.findFirst({
      where: { hotelId, branchId: branch.id, status: "active" },
      orderBy: { createdAt: "asc" },
    });
    if (!dept) {
      dept = await this.prisma.department.create({
        data: {
          hotelOwnerId: hotel.hotelOwnerId,
          hotelId,
          branchId: branch.id,
          displayName: "客房服务",
          code: "room_service",
          status: "active",
        },
      });
    }

    for (const def of builtinServiceDefs()) {
      const published = await this.prisma.serviceItem.findFirst({
        where: { hotelId, code: def.code, status: ConfigLifecycle.PUBLISHED },
        orderBy: { updatedAt: "desc" },
      });
      if (published) {
        if (!published.departmentId) {
          await this.prisma.serviceItem.update({
            where: { id: published.id },
            data: { departmentId: dept.id },
          });
        }
        continue;
      }

      const draft =
        (await this.prisma.serviceItem.findFirst({
          where: { hotelId, code: def.code, status: ConfigLifecycle.DRAFT },
          orderBy: { updatedAt: "desc" },
        })) ??
        (await this.prisma.serviceItem.create({
          data: {
            hotelOwnerId: hotel.hotelOwnerId,
            hotelId,
            branchId: null,
            code: def.code,
            displayName: def.displayName,
            departmentId: dept.id,
            rules: def.rules as unknown as Prisma.InputJsonValue,
            status: ConfigLifecycle.DRAFT,
          },
        }));

      await this.prisma.serviceItem.update({
        where: { id: draft.id },
        data: {
          displayName: def.displayName,
          departmentId: dept.id,
          rules: def.rules as unknown as Prisma.InputJsonValue,
        },
      });

      await this.prisma.serviceItem.updateMany({
        where: {
          hotelId,
          code: def.code,
          status: ConfigLifecycle.PUBLISHED,
          NOT: { id: draft.id },
        },
        data: { status: ConfigLifecycle.DISABLED },
      });
      await this.prisma.serviceItem.update({
        where: { id: draft.id },
        data: { status: ConfigLifecycle.PUBLISHED },
      });
    }
  }

  private assertManage(actor: AuthPrincipal) {
    if (
      this.policies.isPlatformAdmin(actor) ||
      actor.role === AccountRole.HOTEL_OWNER ||
      actor.role === AccountRole.BRANCH_ADMIN
    ) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot manage service catalog");
  }

  private async requireHotel(hotelId: string) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    return hotel;
  }

  private validateRules(rules: ServiceRules) {
    if (!rules?.required_params || !Array.isArray(rules.required_params)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "required_params required");
    }
    if (!rules.confirm_strategy) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "confirm_strategy required");
    }
  }

  private toDto(row: {
    id: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string | null;
    displayName: string;
    code: string;
    departmentId: string | null;
    rules: Prisma.JsonValue | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      hotel_owner_id: row.hotelOwnerId,
      hotel_id: row.hotelId,
      branch_id: row.branchId,
      display_name: row.displayName,
      code: row.code,
      department_id: row.departmentId,
      rules: row.rules,
      status: row.status,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    };
  }
}

function AccountStatusActive() {
  return "active";
}

function builtinServiceDefs(): Array<{
  code: (typeof BUILTIN_SERVICE_CODES)[number];
  displayName: string;
  rules: ServiceRules;
}> {
  return [
    {
      code: ServiceCode.DELIVERY,
      displayName: "客房送物",
      rules: {
        required_params: [
          { key: "item", label: "物品", type: "string" },
          { key: "quantity", label: "数量", type: "number", unit: "份" },
        ],
        confirm_strategy: "guest_confirm",
        sla: { accept_minutes: 5, complete_minutes: 20 },
        notification_template: { title: "客房送物", body: "请尽快为客人送物" },
      },
    },
    {
      code: ServiceCode.CLEANING,
      displayName: "客房清扫",
      rules: {
        required_params: [{ key: "preferred_time", label: "希望时间", type: "string" }],
        confirm_strategy: "guest_confirm",
        sla: { accept_minutes: 10, complete_minutes: 40 },
      },
    },
    {
      code: ServiceCode.DINING,
      displayName: "餐饮送餐",
      rules: {
        required_params: [{ key: "dish", label: "菜品", type: "string" }],
        confirm_strategy: "guest_confirm",
        sla: { accept_minutes: 10, complete_minutes: 45 },
      },
    },
    {
      code: ServiceCode.REPAIR,
      displayName: "维修报修",
      rules: {
        required_params: [{ key: "symptom", label: "故障现象", type: "string" }],
        confirm_strategy: "guest_confirm",
        sla: { accept_minutes: 10, complete_minutes: 60 },
      },
    },
    {
      code: ServiceCode.QUESTION,
      displayName: "酒店咨询",
      rules: {
        required_params: [],
        confirm_strategy: "none",
      },
    },
    {
      code: ServiceCode.GUEST_SERVICE,
      displayName: "客人服务需求",
      rules: {
        required_params: [{ key: "guest_text", label: "客人原话", type: "string" }],
        confirm_strategy: "none",
        sla: { accept_minutes: 5, complete_minutes: 30 },
        notification_template: { title: "客人服务", body: "请尽快处理客人服务需求" },
      },
    },
  ];
}
