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
