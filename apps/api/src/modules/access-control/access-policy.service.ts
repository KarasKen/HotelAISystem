import { Injectable } from "@nestjs/common";
import { AccountRole, ConversationType, SensitiveCapability } from "@hotel/domain";
import type {
  AccountTarget,
  ContactTarget,
  MessageSendTarget,
  PolicyDecision,
  PolicyPrincipal,
  TaskTarget,
} from "./policy.types";

@Injectable()
export class AccessPolicyService {
  canManageAccount(actor: PolicyPrincipal, target: AccountTarget): PolicyDecision {
    if (this.isPlatformAdmin(actor)) {
      if (
        actor.role === AccountRole.SUB_OPS_ADMIN &&
        (target.role === AccountRole.SUB_OPS_ADMIN ||
          target.role === AccountRole.OPS_ADMIN ||
          target.role === AccountRole.SYSTEM_ADMIN)
      ) {
        return { allowed: false, reason: "sub_ops cannot create/modify superior or peer sub_ops" };
      }
      return { allowed: true };
    }

    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id && actor.hotel_owner_id === target.hotel_owner_id) {
        return { allowed: true };
      }
      return { allowed: false, reason: "owner scope mismatch" };
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      // Dual condition: same branch AND created_by_admin_id == actor
      if (
        actor.branch_id &&
        target.branch_id === actor.branch_id &&
        target.created_by_admin_id === actor.account_id
      ) {
        // Branch admin may manage staff/AI they created — not other admins' accounts
        if (target.role === AccountRole.STAFF || target.role === AccountRole.AI) {
          return { allowed: true };
        }
        return { allowed: false, reason: "branch admin may only manage own staff/AI" };
      }
      return {
        allowed: false,
        reason: "branch admin requires both branch_id and created_by_admin_id match",
      };
    }

    if (actor.role === AccountRole.STAFF) {
      return { allowed: false, reason: "staff cannot manage accounts" };
    }

    return { allowed: false, reason: "role cannot manage accounts" };
  }

  canViewContact(actor: PolicyPrincipal, contact: ContactTarget): PolicyDecision {
    if (this.isPlatformAdmin(actor)) return { allowed: true };

    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id === contact.hotel_owner_id) return { allowed: true };
      return { allowed: false, reason: "owner hotel mismatch" };
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (
        actor.branch_id === contact.branch_id &&
        contact.created_by_admin_id === actor.account_id
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: "branch admin contact requires branch + creator match",
      };
    }

    // Ordinary accounts: same branch AI and related people only
    if (actor.branch_id && actor.branch_id === contact.branch_id) {
      if (contact.role === AccountRole.AI || contact.account_id !== null) {
        return { allowed: true };
      }
    }
    return { allowed: false, reason: "contact outside branch visibility" };
  }

  canSendMessage(actor: PolicyPrincipal, target: MessageSendTarget): PolicyDecision {
    if (!target.member_can_send) {
      return { allowed: false, reason: "member cannot send in this conversation" };
    }

    if (actor.role === AccountRole.STAFF && target.target_is_ai) {
      // Staff → AI business messages must be rejected (read-only AI sessions)
      if (target.conversation_type === ConversationType.GUEST_AI ||
          target.conversation_type === ConversationType.AI_STAFF) {
        return { allowed: false, reason: "staff cannot send to AI business sessions" };
      }
    }

    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id === target.hotel_owner_id) return { allowed: true };
      return { allowed: false, reason: "owner hotel mismatch" };
    }

    if (String(target.conversation_type).startsWith("group_")) {
      if (
        actor.role === AccountRole.BRANCH_ADMIN ||
        actor.role === AccountRole.STAFF
      ) {
        return { allowed: true };
      }
      return { allowed: false, reason: "group chat is for personnel accounts" };
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (
        target.conversation_type === ConversationType.STAFF_STAFF ||
        target.conversation_type === ConversationType.AI_STAFF ||
        (actor.branch_id === target.branch_id &&
          (target.created_by_admin_id === null ||
            target.created_by_admin_id === actor.account_id))
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: "branch admin message requires branch + creator scope",
      };
    }

    if (actor.branch_id && actor.branch_id === target.branch_id) {
      if (
        target.conversation_type === ConversationType.STAFF_STAFF ||
        String(target.conversation_type).startsWith("group_")
      ) {
        return { allowed: true };
      }
      if (actor.role === AccountRole.GUEST && target.conversation_type === ConversationType.GUEST_AI) {
        return { allowed: true };
      }
      if (actor.role === AccountRole.AI) {
        return { allowed: true };
      }
    }

    return { allowed: false, reason: "message send denied by scope" };
  }

  canViewTask(actor: PolicyPrincipal, task: TaskTarget): PolicyDecision {
    if (this.isPlatformAdmin(actor)) return { allowed: true };

    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id === task.hotel_owner_id) return { allowed: true };
      return { allowed: false, reason: "owner hotel mismatch" };
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      // Dual: branch AND source AI creator
      if (
        actor.branch_id === task.branch_id &&
        task.source_ai_created_by_admin_id === actor.account_id
      ) {
        return { allowed: true };
      }
      return {
        allowed: false,
        reason: "branch admin task requires branch + source creator match",
      };
    }

    if (actor.role === AccountRole.STAFF) {
      if (actor.branch_id !== task.branch_id) {
        return { allowed: false, reason: "staff cross-branch task denied" };
      }
      // Self or same department — department_id comparison done by caller with actor dept
      if (task.assignee_id === actor.account_id) return { allowed: true };
      return {
        allowed: false,
        reason: "staff task not assigned to self; department check required by query layer",
      };
    }

    return { allowed: false, reason: "role cannot view task" };
  }

  /** Staff department-aware overload used by query layer. */
  canViewTaskForStaff(
    actor: PolicyPrincipal,
    task: TaskTarget,
    actorDepartmentId: string | null,
  ): PolicyDecision {
    if (actor.role !== AccountRole.STAFF) return this.canViewTask(actor, task);
    if (actor.branch_id !== task.branch_id) {
      return { allowed: false, reason: "staff cross-branch task denied" };
    }
    if (task.assignee_id === actor.account_id) return { allowed: true };
    if (
      actorDepartmentId &&
      task.department_id &&
      actorDepartmentId === task.department_id
    ) {
      return { allowed: true };
    }
    return { allowed: false, reason: "staff not related to task assignee/department" };
  }

  canViewSensitive(actor: PolicyPrincipal): PolicyDecision {
    if (
      actor.role === AccountRole.HOTEL_OWNER ||
      actor.capabilities.includes(SensitiveCapability.VIEW_POINTS) ||
      actor.capabilities.includes(SensitiveCapability.VIEW_BALANCE)
    ) {
      return { allowed: true };
    }
    return { allowed: false, reason: "sensitive finance visible to hotel owner only" };
  }

  /**
   * Branch admin dual-scope helper: BOTH conditions required.
   * Satisfying only branch OR only creator is insufficient.
   */
  matchesBranchAndCreator(
    actor: PolicyPrincipal,
    branchId: string | null | undefined,
    createdByAdminId: string | null | undefined,
  ): boolean {
    if (actor.role !== AccountRole.BRANCH_ADMIN) return false;
    return (
      !!actor.branch_id &&
      actor.branch_id === branchId &&
      createdByAdminId === actor.account_id
    );
  }

  isPlatformAdmin(actor: PolicyPrincipal): boolean {
    return (
      actor.role === AccountRole.SYSTEM_ADMIN ||
      actor.role === AccountRole.OPS_ADMIN ||
      actor.role === AccountRole.SUB_OPS_ADMIN
    );
  }
}
