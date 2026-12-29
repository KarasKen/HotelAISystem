import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole } from "@hotel/domain";

/** 老板或副总：组织管理类能力（建经理/分店等），查看范围另受分店约束 */
export function isHotelElevated(role: string): boolean {
  return role === AccountRole.HOTEL_OWNER || role === AccountRole.HOTEL_VP;
}

export function managedBranchIds(actor: AuthPrincipal): string[] {
  return actor.managed_branch_ids ?? [];
}

/** 当前主体是否可见/可管该分店（同酒店校验由调用方另做） */
export function canAccessBranch(actor: AuthPrincipal, branchId: string | null | undefined): boolean {
  if (!branchId) return actor.role === AccountRole.HOTEL_OWNER;
  if (actor.role === AccountRole.HOTEL_OWNER) return true;
  if (actor.role === AccountRole.HOTEL_VP) return managedBranchIds(actor).includes(branchId);
  if (
    actor.role === AccountRole.BRANCH_ADMIN ||
    actor.role === AccountRole.STAFF ||
    actor.role === AccountRole.FRONT_DESK ||
    actor.role === AccountRole.AI ||
    actor.role === AccountRole.GUEST
  ) {
    return actor.branch_id === branchId;
  }
  return false;
}

/** Prisma where 片段：副总限管辖分店；经理/员工限本店；老板不限分店 */
export function branchIdScopeFilter(
  actor: AuthPrincipal,
): { equals?: string; in?: string[] } | undefined {
  if (actor.role === AccountRole.HOTEL_OWNER) return undefined;
  if (actor.role === AccountRole.HOTEL_VP) {
    const ids = managedBranchIds(actor);
    return { in: ids.length > 0 ? ids : ["__none__"] };
  }
  if (actor.branch_id) return { equals: actor.branch_id };
  return { in: ["__none__"] };
}
