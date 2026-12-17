/** 组织 / 账号管理：纯规则与类型（角色可见/可建、排序、分组、过滤、分页、音色选项）。 */
import { avatarText, isPlatformRole, roleLabel } from "../../labels";
import type { Session } from "../../session";

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export const ACCOUNT_PAGE_SIZE = 8;

/** 酒店账号排序权重：越小越靠前，未知角色垫底 */
export const ACCOUNT_ROLE_RANK: Record<string, number> = {
  hotel_owner: 0,
  branch_admin: 1,
  front_desk: 2,
  staff: 3,
  ai: 4,
};

/** 新建密码最短位数（提示文案用；最终以服务端校验为准） */
export const ACCOUNT_PASSWORD_MIN_LENGTH = 6;

/** seed-tts-2.0 需用 uranus 系列音色；后续可按角色扩展更多选项 */
export const ORG_AI_VOICE_SPEAKERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "zh_female_vv_uranus_bigtts", label: "Vivi 女声（默认）" },
  { id: "zh_female_gaolengyujie_uranus_bigtts", label: "高冷御姐" },
];

export const ORG_DEFAULT_AI_VOICE_SPEAKER_ID = ORG_AI_VOICE_SPEAKERS[0]!.id;

export type OrgBranchCreateRole = "staff" | "front_desk" | "ai";
export type OrgBranchAiKind = "room" | "front_desk" | "broadcast";

export const ORG_BRANCH_CREATE_ROLE_OPTIONS: ReadonlyArray<{
  id: OrgBranchCreateRole;
  label: string;
  shortLabel: string;
}> = [
  { id: "staff", label: "服务员", shortLabel: "服务员" },
  { id: "front_desk", label: "前台", shortLabel: "前台" },
  { id: "ai", label: "AI 账号", shortLabel: "AI" },
];

export const ORG_BRANCH_AI_KIND_OPTIONS: ReadonlyArray<{
  id: OrgBranchAiKind;
  label: string;
  shortLabel: string;
}> = [
  { id: "room", label: "客房 AI（可建客房任务）", shortLabel: "客房" },
  { id: "front_desk", label: "前台 AI（接待介绍，不建客房任务）", shortLabel: "前台AI" },
  { id: "broadcast", label: "播报 AI（新任务语音提示两遍）", shortLabel: "播报" },
];

// ---------------------------------------------------------------------------
// 后端行类型
// ---------------------------------------------------------------------------

/** 平台侧「酒店账号」总览行 */
export type OrgHotelAccountRow = {
  id: string;
  display_name: string;
  login_name: string | null;
  role: string;
  status: string;
  hotel_display_name: string | null;
  public_hotel_id: string | null;
  branch_display_name: string | null;
  owner_org_display_name: string | null;
};

/** 酒店内可管理账号（老板 / 经理视角） */
export type OrgManagedAccount = {
  id: string;
  display_name: string;
  login_name?: string | null;
  role: string;
  status: string;
  branch_id?: string | null;
  branch_display_name?: string | null;
  can_reset_password?: boolean;
  can_reset_credentials?: boolean;
  can_delete?: boolean;
  cascade_delete?: boolean;
};

export type OrgPlatformAccountRow = {
  id: string;
  display_name: string;
  login_name: string | null;
  role: string;
  status: string;
  can_reset_password: boolean;
  can_reset_login: boolean;
  can_delete: boolean;
};

export type OrgHotelProfileItem = {
  hotel_id: string;
  display_name: string;
  public_hotel_id: string | null;
};

export type OrgBranchOption = { branch_id: string; display_name: string };

// ---------------------------------------------------------------------------
// 页面范围（谁看到哪些面板）
// ---------------------------------------------------------------------------

export type OrgHub = "menu" | "create" | "list";

export type OrgScope = {
  /** 平台角色：看酒店账号总览 + 平台账号，没有「账号列表 / 生成账号」二级菜单 */
  isPlatform: boolean;
  /** 当前区域；"all" = 全局 */
  region: string;
  /** 老板切到某分店后的「分店模式」 */
  ownerInBranch: boolean;
  /** 分店模式下锁定的分店 id（列表过滤 / 建号目标） */
  lockedBranchId: string | undefined;
  /** 创建页是否展示「酒店账号设置 + 生成酒店经理」 */
  showHotelSetup: boolean;
  /** 创建页是否展示「生成本店服务员 / 前台 / AI」 */
  showBranchCreate: boolean;
  /** 菜单页标题行 */
  headline: string;
  listHint: string;
  createHint: string;
};

export function resolveOrgScope(session: Session, activeRegion?: string): OrgScope {
  const region = activeRegion ?? "all";
  const isOwner = session.role === "hotel_owner";
  const ownerInBranch = isOwner && region !== "all";
  const isBranchAdmin = session.role === "branch_admin";
  const createHint =
    isBranchAdmin || ownerInBranch
      ? "生成服务员 / 前台 / AI"
      : isOwner
        ? "生成酒店经理"
        : "生成账号";
  const headline = `${session.displayName} · ${roleLabel(session.role)}${
    ownerInBranch ? " · 分店模式" : isOwner ? " · 全局" : ""
  }`;
  return {
    isPlatform: isPlatformRole(session.role),
    region,
    ownerInBranch,
    lockedBranchId: ownerInBranch ? region : undefined,
    showHotelSetup: isOwner && !ownerInBranch,
    showBranchCreate: isBranchAdmin || ownerInBranch,
    headline,
    listHint: ownerInBranch ? "本分店账号 · 删除 · 重置" : "删除 · 重置密码 · 重置账号",
    createHint,
  };
}

// ---------------------------------------------------------------------------
// 账号列表：分组 / 排序 / 过滤 / 分页
// ---------------------------------------------------------------------------

export function accountGroupKey(item: OrgManagedAccount): string {
  return item.branch_display_name?.trim() || (item.role === "hotel_owner" ? "酒店本部" : "未分店");
}

export function sortManagedAccounts(rows: OrgManagedAccount[]): OrgManagedAccount[] {
  return rows.slice().sort((a, b) => {
    const ga = accountGroupKey(a);
    const gb = accountGroupKey(b);
    if (ga !== gb) return ga.localeCompare(gb, "zh-CN");
    const ra = ACCOUNT_ROLE_RANK[a.role] ?? 9;
    const rb = ACCOUNT_ROLE_RANK[b.role] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.display_name.localeCompare(b.display_name, "zh-CN");
  });
}

export function filterManagedAccounts(rows: OrgManagedAccount[], query: string): OrgManagedAccount[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((item) =>
    [
      item.display_name,
      item.login_name ?? "",
      roleLabel(item.role),
      item.branch_display_name ?? "",
      item.status,
    ]
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
}

export type AccountPageInfo = {
  totalPages: number;
  currentPage: number;
  start: number;
  end: number;
};

export function paginateAccounts(total: number, page: number, pageSize = ACCOUNT_PAGE_SIZE): AccountPageInfo {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  return {
    totalPages,
    currentPage,
    start: (currentPage - 1) * pageSize,
    end: currentPage * pageSize,
  };
}

/** 解析页码输入；非数字返回 null，其余夹在 [1, totalPages] */
export function parseAccountPageInput(raw: string, totalPages: number): number | null {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(totalPages, Math.max(1, parsed));
}

/** 当前页已排序账号按组归并（保持出现顺序） */
export function groupAccountsByBranch(rows: OrgManagedAccount[]): Array<[string, OrgManagedAccount[]]> {
  const map = new Map<string, OrgManagedAccount[]>();
  for (const item of rows) {
    const key = accountGroupKey(item);
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  return [...map.entries()];
}

/** 列表行渲染所需字段（UI 只读，不再自己做文案/权限判断） */
export type AccountRowView = {
  id: string;
  account: OrgManagedAccount;
  title: string;
  subtitle: string;
  avatar: string;
  canResetPassword: boolean;
  canResetCredentials: boolean;
  canDelete: boolean;
  /** 没有任何可用操作 = 当前账号 / 上级账号 */
  noActions: boolean;
};

export function toAccountRowView(item: OrgManagedAccount): AccountRowView {
  const canResetPassword = Boolean(item.can_reset_password);
  const canResetCredentials = Boolean(item.can_reset_credentials);
  const canDelete = Boolean(item.can_delete);
  return {
    id: item.id,
    account: item,
    title: `${item.display_name} · ${roleLabel(item.role)}`,
    subtitle: `${item.login_name ?? "—"} · ${item.status}`,
    avatar: avatarText(item.display_name, "账"),
    canResetPassword,
    canResetCredentials,
    canDelete,
    noActions: !canResetPassword && !canResetCredentials && !canDelete,
  };
}

/** 删除酒店经理（或后端标注级联）需要第三次确认 */
export function accountNeedsCascadeConfirm(row: OrgManagedAccount): boolean {
  return row.role === "branch_admin" || Boolean(row.cascade_delete);
}

export function orgAccountListDescription(branchLocked: boolean): string {
  return branchLocked
    ? "当前分店模式下仅显示本分店账号，可搜索、翻页并管理。"
    : "按分店归类，可搜索、翻页，并管理下级账号。";
}

/** 酒店经理账号列表的额外提示 */
export function orgAccountListExtraNote(session: Session): string | null {
  return session.role === "branch_admin" ? "仅显示本分店且由当前管理员创建的账号。" : null;
}

// ---------------------------------------------------------------------------
// 平台账号
// ---------------------------------------------------------------------------

export function orgPlatformCreateRole(session: Session): "ops_admin" | "sub_ops_admin" {
  return session.role === "system_admin" ? "ops_admin" : "sub_ops_admin";
}

export function orgCanCreatePlatformAccount(session: Session): boolean {
  return session.role === "system_admin" || session.role === "ops_admin";
}

export function orgPlatformAccountsDescription(session: Session): string {
  if (session.role === "system_admin") return "可创建运营管理员，并重置其密码与登录账号。";
  if (session.role === "ops_admin") return "可创建自己的子运营管理员，并重置密码或删除。";
  return "子运营不能新增子运营，也不能修改上级账号。";
}

// ---------------------------------------------------------------------------
// 创建成功文案
// ---------------------------------------------------------------------------

export function orgBranchCreateSuccessText(role: OrgBranchCreateRole, aiKind: OrgBranchAiKind): string {
  if (role === "ai") {
    return aiKind === "front_desk"
      ? "前台 AI 账号已生成"
      : aiKind === "broadcast"
        ? "播报 AI 账号已生成"
        : "客房 AI 账号已生成";
  }
  return role === "front_desk" ? "前台账号已生成" : "服务员账号已生成";
}
