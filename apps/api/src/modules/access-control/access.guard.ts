import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import type { AuthedRequest } from "../auth/auth.guard";
import { AccessAuditService } from "./access-audit.service";
import { AccessPolicyService } from "./access-policy.service";
import {
  ACCESS_META_KEY,
  type AccessRequirement,
} from "./require-access.decorator";
import type {
  AccountTarget,
  ContactTarget,
  MessageSendTarget,
  TaskTarget,
} from "./policy.types";

/**
 * Controllers declare @RequireAccess(...). Target resource is expected on
 * request.accessTarget (set by upstream pipes/resolvers).
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policies: AccessPolicyService,
    private readonly audit: AccessAuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = this.reflector.getAllAndOverride<AccessRequirement | undefined>(
      ACCESS_META_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;

    const req = context.switchToHttp().getRequest<
      AuthedRequest & {
        accessTarget?: unknown;
        requestId?: string;
      }
    >();
    const actor = req.principal;
    if (!actor) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Authentication required");
    }

    const decision = this.evaluate(requirement.action, actor, req.accessTarget);
    if (!decision.allowed) {
      await this.audit.recordDenial({
        actor,
        action: requirement.action,
        targetType: requirement.action,
        targetId:
          typeof req.accessTarget === "object" &&
          req.accessTarget &&
          "id" in req.accessTarget
            ? String((req.accessTarget as { id: unknown }).id)
            : "unknown",
        reason: decision.reason,
        requestId: req.requestId,
      });
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
    }
    return true;
  }

  private evaluate(
    action: AccessRequirement["action"],
    actor: NonNullable<AuthedRequest["principal"]>,
    target: unknown,
  ) {
    switch (action) {
      case "manage_account":
        return this.policies.canManageAccount(actor, target as AccountTarget);
      case "view_contact":
        return this.policies.canViewContact(actor, target as ContactTarget);
      case "send_message":
        return this.policies.canSendMessage(actor, target as MessageSendTarget);
      case "view_task":
        return this.policies.canViewTask(actor, target as TaskTarget);
      case "view_sensitive":
        return this.policies.canViewSensitive(actor);
      default:
        return { allowed: false as const, reason: "unknown access action" };
    }
  }
}
