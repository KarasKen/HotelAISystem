import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import type { PolicyPrincipal } from "./policy.types";

@Injectable()
export class AccessAuditService {
  private readonly logger = new Logger(AccessAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async recordDenial(input: {
    actor: PolicyPrincipal;
    action: string;
    targetType: string;
    targetId: string;
    reason: string;
    requestId?: string;
  }): Promise<void> {
    this.logger.warn(
      `access denied action=${input.action} target=${input.targetType}:${input.targetId} account=${input.actor.account_id}`,
    );
    try {
      await this.prisma.auditLog.create({
        data: {
          hotelOwnerId: input.actor.hotel_owner_id,
          hotelId: input.actor.hotel_id,
          branchId: input.actor.branch_id,
          actorAccountId: input.actor.account_id,
          action: `access_denied:${input.action}`,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
          requestId: input.requestId ?? null,
          afterSummary: {
            role: input.actor.role,
            branch_id: input.actor.branch_id,
          },
        },
      });
    } catch (error) {
      // Do not fail the request path if audit sink is unavailable during scaffold.
      this.logger.error(
        `failed to persist access denial audit: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }
}
