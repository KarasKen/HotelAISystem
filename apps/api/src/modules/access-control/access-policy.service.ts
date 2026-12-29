import { Injectable } from "@nestjs/common";
import { AccountRole, ConversationType, SensitiveCapability } from "@hotel/domain";
import { canAccessBranch } from "./branch-scope";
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

    if (actor.role === AccountRole.HOTEL_VP) {
      if (!actor.hotel_owner_id || actor.hotel_owner_id !== target.hotel_owner_id) {
        return { allowed: false, reason: "vp hotel mismatch" };
      }
      if (target.role === AccountRole.HOTEL_OWNER || target.role === AccountRole.HOTEL_VP) {
        return { allowed: false, reason: "vp cannot manage owner or peer vp" };
      }
      if (target.branch_id && !canAccessBranch(actor, target.branch_id)) {
        return { allowed: false, reason: "vp branch scope mismatch" };
      }
      return { allowed: true };
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      // Dual condition: same branch AND created_by_admin_id == actor
      if (
        actor.branch_id &&
        target.branch_id === actor.branch_id &&
        target.created_by_admin_id === actor.account_id
      ) {
        // Branch admin may manage staff/AI they created — not other admins' accounts
        if (
          target.role === AccountRole.STAFF ||
          target.role === AccountRole.FRONT_DESK ||
          target.role === AccountRole.AI
        ) {
          return { allowed: true };
        }
        return { allowed: false, reason: "branch admin may only manage own staff/front_desk/AI" };
      }
      return {
        allowed: false,
        reason: "branch admin requires both branch_id and created_by_admin_id match",
      };
    }

    if (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) {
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

    if (actor.role === AccountRole.HOTEL_VP) {
      if (actor.hotel_owner_id !== contact.hotel_owner_id) {
        return { allowed: false, reason: "vp hotel mismatch" };
      }
      // 老板 / 平级副总：无分店也能见（通讯录不能空）
      if (contact.role === AccountRole.HOTEL_OWNER || contact.role === AccountRole.HOTEL_VP) {
        return { allowed: true };
      }
      if (!canAccessBranch(actor, contact.branch_id)) {
        return { allowed: false, reason: "vp branch scope mismatch" };
      }
      return { allowed: true };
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

    if (
      actor.role === AccountRole.STAFF &&
      target.target_is_ai &&
      (target.conversation_type === ConversationType.GUEST_AI ||
        target.conversation_type === ConversationType.AI_STAFF)
    ) {
      // 服务员 → AI 业务会话只读；前台与经理共用 AI 会话，可发送
      return { allowed: false, reason: "staff cannot send to AI business sessions" };
    }

    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id === target.hotel_owner_id) return { allowed: true };
      return { allowed: false, reason: "owner hotel mismatch" };
    }

    if (actor.role === AccountRole.HOTEL_VP) {
      if (actor.hotel_owner_id !== target.hotel_owner_id) {
        return { allowed: false, reason: "vp hotel mismatch" };
      }
      const type = String(target.conversation_type);
      // 全酒店级群（全员/经理/副总）不限管辖分店
      if (type === "group_all" || type === "group_managers" || type === "group_vps") {
        return { allowed: true };
      }
      // 人员私聊（含老板/平级副总）：同酒店且已是成员即可
      if (!target.branch_id || type === "staff_staff") {
        return { allowed: true };
      }
      if (!canAccessBranch(actor, target.branch_id)) {
        return { allowed: false, reason: "vp branch scope mismatch" };
      }
      return { allowed: true };
    }

    if (String(target.conversation_type).startsWith("group_")) {
      if (
        actor.role === AccountRole.BRANCH_ADMIN ||
        actor.role === AccountRole.HOTEL_VP ||
        actor.role === AccountRole.STAFF ||
        actor.role === AccountRole.FRONT_DESK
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

    // 前台：同分区 AI 会话与人员会话均可发（与经理同权）
    if (actor.role === AccountRole.FRONT_DESK && actor.branch_id === target.branch_id) {
      if (
        target.conversation_type === ConversationType.AI_STAFF ||
        target.conversation_type === ConversationType.STAFF_STAFF ||
        String(target.conversation_type).startsWith("group_")
      ) {
        return { allowed: true };
      }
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

    if (actor.role === AccountRole.HOTEL_VP) {
      if (actor.hotel_owner_id !== task.hotel_owner_id) {
        return { allowed: false, reason: "vp hotel mismatch" };
      }
      if (!canAccessBranch(actor, task.branch_id)) {
        return { allowed: false, reason: "vp branch scope mismatch" };
      }
      return { allowed: true };
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (actor.branch_id === task.branch_id) return { allowed: true };
      return { allowed: false, reason: "branch admin cross-branch task denied" };
    }

    if (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) {
      if (actor.branch_id === task.branch_id) return { allowed: true };
      return { allowed: false, reason: "staff cross-branch task denied" };
    }

    return { allowed: false, reason: "role cannot view task" };
  }

  /** Staff/前台：本分店任务全员可见（AI 发布任务需全店履约） */
  canViewTaskForStaff(
    actor: PolicyPrincipal,
    task: TaskTarget,
    _actorDepartmentId: string | null,
  ): PolicyDecision {
    if (actor.role !== AccountRole.STAFF && actor.role !== AccountRole.FRONT_DESK) {
      return this.canViewTask(actor, task);
    }
    if (actor.branch_id === task.branch_id) return { allowed: true };
    return { allowed: false, reason: "staff cross-branch task denied" };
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
