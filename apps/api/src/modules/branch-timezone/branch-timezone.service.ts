import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import {
  DEFAULT_BRANCH_TIMEZONE,
  isValidTimeZone,
  safeBranchTimeZone,
} from "../../common/timezone";
import { PrismaService } from "../../prisma/prisma.service";
import { canAccessBranch } from "../access-control/branch-scope";
import { AuditActions, AuditService } from "../audit/audit.service";

export type BranchTimezoneQuery = {
  hotel_id?: string;
  branch_id?: string;
};

export type BranchTimezoneUpdateBody = {
  timezone?: string;
};

@Injectable()
export class BranchTimezoneService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async read(actor: AuthPrincipal, query: BranchTimezoneQuery) {
    const branchId = this.resolveReadableBranch(actor, query);
    if (!branchId) {
      return {
        need_branch: true,
        can_edit: false,
        timezone: DEFAULT_BRANCH_TIMEZONE,
        branch_id: null,
        branch_name: null,
      };
    }
    const branch = await this.requireBranch(actor, branchId);
    return {
      need_branch: false,
      can_edit: this.canEdit(actor),
      timezone: safeBranchTimeZone(branch.timezone),
      branch_id: branch.id,
      branch_name: branch.displayName,
    };
  }

  async update(actor: AuthPrincipal, query: BranchTimezoneQuery, body: BranchTimezoneUpdateBody) {
    if (!this.canEdit(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店经理以及上级账号可以设置分店时区");
    }
    const branchId = this.resolveWritableBranch(actor, query);
    const timezone = (body.timezone ?? "").trim();
    if (!timezone || !isValidTimeZone(timezone)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写有效的 IANA 时区，例如 Asia/Tokyo");
    }
    const branch = await this.requireBranch(actor, branchId);
    await this.prisma.hotelBranch.update({
      where: { id: branchId },
      data: { timezone },
    });
    await this.audit.append({
      actor,
      hotelId: actor.hotel_id ?? undefined,
      branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "HotelBranch",
      targetId: branchId,
      beforeSummary: { timezone: branch.timezone },
      afterSummary: { timezone, purpose: "hotel.branch.timezone" },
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

  private resolveReadableBranch(actor: AuthPrincipal, query: BranchTimezoneQuery): string | null {
    if (actor.role === AccountRole.BRANCH_ADMIN) return actor.branch_id;
    if (actor.role === AccountRole.HOTEL_OWNER || actor.role === AccountRole.HOTEL_VP) {
      return query.branch_id?.trim() || null;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权查看分店时区");
  }

  private resolveWritableBranch(actor: AuthPrincipal, query: BranchTimezoneQuery): string {
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "经理未绑定分店");
      }
      if (query.branch_id && query.branch_id !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能设置本分店的时区");
      }
      return actor.branch_id;
    }
    const branchId = query.branch_id?.trim();
    if (!branchId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "请先进入分店后再修改时区");
    }
    return branchId;
  }

  private async requireBranch(actor: AuthPrincipal, branchId: string) {
    const hotelId = actor.hotel_id;
    if (!hotelId || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "缺少酒店范围");
    }
    if (actor.role === AccountRole.HOTEL_VP && !canAccessBranch(actor, branchId)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能设置管辖分店的时区");
    }
    if (actor.role === AccountRole.BRANCH_ADMIN && actor.branch_id !== branchId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能查看本分店的时区");
    }
    const branch = await this.prisma.hotelBranch.findFirst({
      where: { id: branchId, hotelId, hotelOwnerId: actor.hotel_owner_id },
      select: { id: true, displayName: true, timezone: true },
    });
    if (!branch) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
    return branch;
  }
}
