import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { PrismaService } from "../../prisma/prisma.service";

export interface WriteAuditInput {
  actor?: AuthPrincipal | null;
  hotelOwnerId?: string | null;
  hotelId?: string | null;
  branchId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  beforeSummary?: Prisma.InputJsonValue;
  afterSummary?: Prisma.InputJsonValue;
  reason?: string;
  requestId?: string;
}

/** Minimum audit event kinds from design ch.2 */
export const AuditActions = {
  ACCOUNT_GRANT: "account.grant",
  ROOM_DEVICE_BIND: "room_device.bind",
  CONFIG_PUBLISH: "config.publish",
  TASK_MANUAL_INTERVENTION: "task.manual_intervention",
  SENSITIVE_ACCESS: "sensitive.access",
  REMOTE_BINDING_ISSUE: "remote_binding.issue",
  REMOTE_BINDING_REVOKE: "remote_binding.revoke",
  STAY_CHECKOUT_ARCHIVE: "stay.checkout_archive",
  COMPLETED_LIBRARY_PURGE: "archive.completed_library_purge",
} as const;

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
  ) {}

  /** Append-only write. Never update/delete via this service. */
  async append(input: WriteAuditInput) {
    return this.prisma.auditLog.create({
      data: {
        hotelOwnerId: input.hotelOwnerId ?? input.actor?.hotel_owner_id ?? null,
        hotelId: input.hotelId ?? input.actor?.hotel_id ?? null,
        branchId: input.branchId ?? input.actor?.branch_id ?? null,
        actorAccountId: input.actor?.account_id ?? null,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        beforeSummary: input.beforeSummary ?? undefined,
        afterSummary: input.afterSummary ?? undefined,
        reason: input.reason ?? null,
        requestId: input.requestId ?? null,
      },
    });
  }

  async query(actor: AuthPrincipal, input: {
    hotel_id?: string;
    branch_id?: string;
    action?: string;
    target_type?: string;
    cursor?: string;
    limit?: number;
  }) {
    if (
      actor.role !== AccountRole.HOTEL_OWNER &&
      !actor.capabilities.includes("view_audit") &&
      !this.policies.isPlatformAdmin(actor)
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Audit query not permitted");
    }

    const limit = Math.min(input.limit ?? 50, 100);
    const where: Prisma.AuditLogWhereInput = {};

    if (this.policies.isPlatformAdmin(actor)) {
      if (input.hotel_id) where.hotelId = input.hotel_id;
      if (input.branch_id) where.branchId = input.branch_id;
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id;
      if (input.hotel_id) where.hotelId = input.hotel_id;
      if (input.branch_id) where.branchId = input.branch_id;
    } else {
      // Branch admin with view_audit: dual scope — own branch only
      where.branchId = actor.branch_id;
      where.hotelId = actor.hotel_id;
    }

    if (input.action) where.action = input.action;
    if (input.target_type) where.targetType = input.target_type;
    if (input.cursor) {
      where.createdAt = { lt: new Date(input.cursor) };
    }

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        target_type: row.targetType,
        target_id: row.targetId,
        actor_account_id: row.actorAccountId,
        hotel_id: row.hotelId,
        branch_id: row.branchId,
        reason: row.reason,
        request_id: row.requestId,
        before_summary: row.beforeSummary,
        after_summary: row.afterSummary,
        created_at: row.createdAt.toISOString(),
      })),
      next_cursor: rows.length ? rows[rows.length - 1]?.createdAt.toISOString() ?? null : null,
    };
  }
}
