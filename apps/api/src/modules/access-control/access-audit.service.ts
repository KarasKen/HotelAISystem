import { Injectable, Logger, Optional } from "@nestjs/common";
import { AuditService } from "../audit/audit.service";
import type { PolicyPrincipal } from "./policy.types";

@Injectable()
export class AccessAuditService {
  private readonly logger = new Logger(AccessAuditService.name);

  constructor(@Optional() private readonly audit?: AuditService) {}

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
    if (!this.audit) return;
    try {
      await this.audit.append({
        actor: input.actor,
        action: `access_denied:${input.action}`,
        targetType: input.targetType,
        targetId: input.targetId,
        reason: input.reason,
        requestId: input.requestId,
        afterSummary: {
          role: input.actor.role,
          branch_id: input.actor.branch_id,
        },
      });
    } catch (error) {
      this.logger.error(
        `failed to persist access denial audit: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }
}
