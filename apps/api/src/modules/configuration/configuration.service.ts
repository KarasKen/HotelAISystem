import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ConfigLifecycle, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { withTransaction } from "../../common/persistence/transaction";
import { AuditActions, AuditService } from "../audit/audit.service";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { PrismaService } from "../../prisma/prisma.service";

export type ConfigKind = "service_catalog" | "knowledge" | "ai_persona" | "ai_skill";

@Injectable()
export class ConfigurationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policies: AccessPolicyService,
  ) {}

  async createDraft(actor: AuthPrincipal, input: {
    hotel_owner_id: string;
    hotel_id: string;
    branch_id?: string | null;
    kind: ConfigKind;
    payload: Record<string, unknown>;
  }) {
    this.assertCanPublish(actor, input.hotel_owner_id, input.hotel_id, input.branch_id ?? null);
    this.validatePayload(input.kind, input.payload);

    const latest = await this.prisma.configVersion.findFirst({
      where: { hotelId: input.hotel_id, kind: input.kind },
      orderBy: { version: "desc" },
    });
    const version = (latest?.version ?? 0) + 1;

    const row = await this.prisma.configVersion.create({
      data: {
        hotelOwnerId: input.hotel_owner_id,
        hotelId: input.hotel_id,
        branchId: input.branch_id ?? null,
        kind: input.kind,
        version,
        status: ConfigLifecycle.DRAFT,
        payload: input.payload as Prisma.InputJsonValue,
      },
    });
    return this.toDto(row);
  }

  async publish(actor: AuthPrincipal, id: string, requestId?: string) {
    return withTransaction(this.prisma, async (tx) => {
      const draft = await tx.configVersion.findUnique({ where: { id } });
      if (!draft) {
        throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Config version not found");
      }
      if (draft.status !== ConfigLifecycle.DRAFT) {
        throw new PersistenceError(
          ErrorReasonCode.CONFLICT,
          "Only draft versions can be published",
        );
      }
      this.assertCanPublish(
        actor,
        draft.hotelOwnerId,
        draft.hotelId,
        draft.branchId,
      );
      this.validatePayload(draft.kind as ConfigKind, draft.payload as Record<string, unknown>);

      // Disable previously published versions of same kind (immutable history kept).
      await tx.configVersion.updateMany({
        where: {
          hotelId: draft.hotelId,
          kind: draft.kind,
          status: ConfigLifecycle.PUBLISHED,
        },
        data: { status: ConfigLifecycle.DISABLED },
      });

      const published = await tx.configVersion.update({
        where: { id: draft.id },
        data: {
          status: ConfigLifecycle.PUBLISHED,
          publishedAt: new Date(),
        },
      });

      await this.audit.append({
        actor,
        hotelOwnerId: published.hotelOwnerId,
        hotelId: published.hotelId,
        branchId: published.branchId,
        action: AuditActions.CONFIG_PUBLISH,
        targetType: "ConfigVersion",
        targetId: published.id,
        afterSummary: {
          kind: published.kind,
          version: published.version,
          status: published.status,
        },
        requestId,
      });

      return this.toDto(published);
    });
  }

  async disable(actor: AuthPrincipal, id: string) {
    const row = await this.prisma.configVersion.findUnique({ where: { id } });
    if (!row) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Config version not found");
    }
    this.assertCanPublish(actor, row.hotelOwnerId, row.hotelId, row.branchId);
    if (row.status === ConfigLifecycle.DRAFT) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Disable applies to published versions");
    }
    const updated = await this.prisma.configVersion.update({
      where: { id },
      data: { status: ConfigLifecycle.DISABLED },
    });
    return this.toDto(updated);
  }

  /**
   * Rollback creates a NEW draft/published version that copies historical payload.
   * Never mutates the historical row in place.
   */
  async rollback(actor: AuthPrincipal, historicalId: string, requestId?: string) {
    return withTransaction(this.prisma, async (tx) => {
      const historical = await tx.configVersion.findUnique({ where: { id: historicalId } });
      if (!historical) {
        throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Historical config not found");
      }
      this.assertCanPublish(
        actor,
        historical.hotelOwnerId,
        historical.hotelId,
        historical.branchId,
      );

      const latest = await tx.configVersion.findFirst({
        where: { hotelId: historical.hotelId, kind: historical.kind },
        orderBy: { version: "desc" },
      });
      const version = (latest?.version ?? 0) + 1;

      const draft = await tx.configVersion.create({
        data: {
          hotelOwnerId: historical.hotelOwnerId,
          hotelId: historical.hotelId,
          branchId: historical.branchId,
          kind: historical.kind,
          version,
          status: ConfigLifecycle.DRAFT,
          payload: historical.payload as Prisma.InputJsonValue,
        },
      });

      await tx.configVersion.updateMany({
        where: {
          hotelId: draft.hotelId,
          kind: draft.kind,
          status: ConfigLifecycle.PUBLISHED,
        },
        data: { status: ConfigLifecycle.DISABLED },
      });

      const published = await tx.configVersion.update({
        where: { id: draft.id },
        data: {
          status: ConfigLifecycle.PUBLISHED,
          publishedAt: new Date(),
        },
      });

      await this.audit.append({
        actor,
        hotelOwnerId: published.hotelOwnerId,
        hotelId: published.hotelId,
        branchId: published.branchId,
        action: AuditActions.CONFIG_PUBLISH,
        targetType: "ConfigVersion",
        targetId: published.id,
        reason: `rollback_from:${historical.id}`,
        beforeSummary: { from_version_id: historical.id, from_version: historical.version },
        afterSummary: { kind: published.kind, version: published.version },
        requestId,
      });

      return this.toDto(published);
    });
  }

  async getPublishedSnapshot(hotelId: string, kind: ConfigKind) {
    const row = await this.prisma.configVersion.findFirst({
      where: { hotelId, kind, status: ConfigLifecycle.PUBLISHED },
      orderBy: { version: "desc" },
    });
    return row ? this.toDto(row) : null;
  }

  private assertCanPublish(
    actor: AuthPrincipal,
    hotelOwnerId: string,
    hotelId: string,
    branchId: string | null,
  ) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER && actor.hotel_owner_id === hotelOwnerId) return;
    if (
      actor.role === AccountRole.BRANCH_ADMIN &&
      actor.hotel_id === hotelId &&
      (!branchId || branchId === actor.branch_id)
    ) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Not allowed to manage configuration");
  }

  private validatePayload(kind: ConfigKind, payload: Record<string, unknown>) {
    if (!payload || typeof payload !== "object") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "payload required");
    }
    if (kind === "service_catalog" && !payload["items"]) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "service_catalog payload requires items",
      );
    }
    if (kind === "knowledge" && !payload["entries"]) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "knowledge payload requires entries",
      );
    }
    if ((kind === "ai_persona" || kind === "ai_skill") && !payload["name"]) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        `${kind} payload requires name`,
      );
    }
  }

  private toDto(row: {
    id: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string | null;
    kind: string;
    version: number;
    status: string;
    payload: Prisma.JsonValue;
    publishedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      hotel_owner_id: row.hotelOwnerId,
      hotel_id: row.hotelId,
      branch_id: row.branchId,
      kind: row.kind,
      version: row.version,
      status: row.status,
      payload: row.payload,
      published_at: row.publishedAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    };
  }
}
