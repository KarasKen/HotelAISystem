import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { canAccessBranch } from "../access-control/branch-scope";

export const GUEST_MIC_IDLE_DEFAULT_SECONDS = 5;
export const GUEST_MIC_IDLE_MIN_SECONDS = 3;
export const GUEST_MIC_IDLE_MAX_SECONDS = 60;

export type GuestMicIdleQuery = {
  hotel_id?: string;
  branch_id?: string;
};

export type GuestMicIdleUpdateBody = {
  idle_close_seconds?: number;
};

@Injectable()
export class GuestMicIdleService {
  constructor(private readonly prisma: PrismaService) {}

  async read(actor: AuthPrincipal, query: GuestMicIdleQuery) {
    const branchId = this.resolveReadableBranch(actor, query);
    if (!branchId) {
      return {
        need_branch: true,
        can_edit: false,
        idle_close_seconds: GUEST_MIC_IDLE_DEFAULT_SECONDS,
        min_seconds: GUEST_MIC_IDLE_MIN_SECONDS,
        max_seconds: GUEST_MIC_IDLE_MAX_SECONDS,
        branch_id: null,
        branch_name: null,
      };
    }
    const branch = await this.requireBranch(actor, branchId);
    return {
      need_branch: false,
      can_edit: this.canEdit(actor),
      idle_close_seconds: branch.guestMicIdleCloseSeconds,
      min_seconds: GUEST_MIC_IDLE_MIN_SECONDS,
      max_seconds: GUEST_MIC_IDLE_MAX_SECONDS,
      branch_id: branch.id,
      branch_name: branch.displayName,
    };
  }

  /** 客房 AI 读取本店生效秒数。读失败时由调用方回落到默认 5 秒。 */
  async readForRoomAi(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.AI || !actor.branch_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有客房 AI 可以读取自动关麦时间");
    }
    const branch = await this.prisma.hotelBranch.findUnique({
      where: { id: actor.branch_id },
      select: { guestMicIdleCloseSeconds: true },
    });
    return {
      idle_close_seconds: branch?.guestMicIdleCloseSeconds ?? GUEST_MIC_IDLE_DEFAULT_SECONDS,
    };
  }

  async update(actor: AuthPrincipal, query: GuestMicIdleQuery, body: GuestMicIdleUpdateBody) {
    if (!this.canEdit(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店经理以及上级账号可以设置自动关麦时间");
    }
    const branchId = this.resolveWritableBranch(actor, query);
    const seconds = Number(body.idle_close_seconds);
    if (!Number.isInteger(seconds) || seconds < GUEST_MIC_IDLE_MIN_SECONDS || seconds > GUEST_MIC_IDLE_MAX_SECONDS) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        `请填写 ${GUEST_MIC_IDLE_MIN_SECONDS} 到 ${GUEST_MIC_IDLE_MAX_SECONDS} 之间的整数秒`,
      );
    }
    await this.requireBranch(actor, branchId);
    await this.prisma.hotelBranch.update({
      where: { id: branchId },
      data: { guestMicIdleCloseSeconds: seconds },
    });
    return this.read(actor, { ...query, branch_id: branchId });
  }

  private canEdit(actor: AuthPrincipal): boolean {
    return (
      actor.role === AccountRole.HOTEL_OWNER ||
      actor.role === AccountRole.HOTEL_VP ||
      actor.role === AccountRole.BRANCH_ADMIN
    );
  }

  private resolveReadableBranch(actor: AuthPrincipal, query: GuestMicIdleQuery): string | null {
    if (actor.role === AccountRole.AI) return actor.branch_id;
    if (actor.role === AccountRole.BRANCH_ADMIN) return actor.branch_id;
    if (actor.role === AccountRole.HOTEL_OWNER || actor.role === AccountRole.HOTEL_VP) {
      return query.branch_id?.trim() || null;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权查看自动关麦设置");
  }

  private resolveWritableBranch(actor: AuthPrincipal, query: GuestMicIdleQuery): string {
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "经理未绑定分店");
      }
      if (query.branch_id && query.branch_id !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能设置本分店的自动关麦时间");
      }
      return actor.branch_id;
    }
    const branchId = query.branch_id?.trim();
    if (!branchId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "请先进入分店后再修改自动关麦时间");
    }
    return branchId;
  }

  private async requireBranch(actor: AuthPrincipal, branchId: string) {
    const hotelId = actor.hotel_id;
    if (!hotelId || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "缺少酒店范围");
    }
    if (actor.role === AccountRole.HOTEL_VP && !canAccessBranch(actor, branchId)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能设置管辖分店的自动关麦时间");
    }
    if (
      (actor.role === AccountRole.BRANCH_ADMIN || actor.role === AccountRole.AI) &&
      actor.branch_id !== branchId
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能查看本分店的自动关麦时间");
    }
    const branch = await this.prisma.hotelBranch.findFirst({
      where: { id: branchId, hotelId, hotelOwnerId: actor.hotel_owner_id },
      select: { id: true, displayName: true, guestMicIdleCloseSeconds: true },
    });
    if (!branch) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
    return branch;
  }
}
