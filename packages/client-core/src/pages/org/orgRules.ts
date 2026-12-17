/** 组织 / 账号管理：纯规则与类型（角色可见/可建、排序、分组、过滤、分页、音色选项）。 */
import { avatarText, isPlatformRole, roleLabel } from "../../labels";
import type { Session } from "../../session";
import type { OrgAiVoice, OrgAiVoiceGender } from "./aiVoices";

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

/** 创建账号时设置初始密码的校验：长度 + 二次确认一致；通过返回 null */
export function orgPasswordError(password: string, confirmPassword: string): string | null {
  if (password.length < ACCOUNT_PASSWORD_MIN_LENGTH) {
    return `初始密码至少 ${ACCOUNT_PASSWORD_MIN_LENGTH} 位`;
  }
  if (password !== confirmPassword) return "两次输入的密码不一致，请重新确认";
  return null;
}

/** 默认音色（seed-tts-2.0 uranus 系列）。可选列表由后端目录提供，失效音色会被后端自动剔除 */
export const ORG_DEFAULT_AI_VOICE_SPEAKER_ID = "zh_female_vv_uranus_bigtts";

export type OrgAiVoiceFilter = {
  query: string;
  gender: "all" | OrgAiVoiceGender;
  scene: string;
};

export function orgAiVoiceScenes(voices: ReadonlyArray<OrgAiVoice>): ReadonlyArray<string> {
  return [...new Set(voices.map((voice) => voice.scene))];
}

export const ORG_EMPTY_AI_VOICE_FILTER: OrgAiVoiceFilter = { query: "", gender: "all", scene: "all" };

/** 目录里找不到（已被自动下线 / 目录尚未加载）时按 id 兜底，并提示需要重选 */
export function orgAiVoiceLabel(
  id: string | null | undefined,
  voices: ReadonlyArray<OrgAiVoice>,
  loaded = true,
): string {
  if (!id) return "未设置";
  const voice = voices.find((item) => item.id === id);
  if (!voice) return loaded ? `${id}（已下线，请重选）` : id;
  return id === ORG_DEFAULT_AI_VOICE_SPEAKER_ID ? `${voice.label}（默认）` : voice.label;
}

/** 音色列表筛选：关键词（名称/场景/ID）+ 性别 + 场景；已选中的音色始终保留在结果里，避免选中项被筛掉看不见 */
export function filterAiVoices(
  voices: ReadonlyArray<OrgAiVoice>,
  filter: OrgAiVoiceFilter,
  selectedId?: string | null,
): ReadonlyArray<OrgAiVoice> {
  const q = filter.query.trim().toLowerCase();
  return voices.filter((voice) => {
    if (selectedId && voice.id === selectedId) return true;
    if (filter.gender !== "all" && voice.gender !== filter.gender) return false;
    if (filter.scene !== "all" && voice.scene !== filter.scene) return false;
    if (!q) return true;
    return `${voice.label} ${voice.scene} ${voice.id}`.toLowerCase().includes(q);
  });
}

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

export type OrgAiGender = "female" | "male" | "other";

export const ORG_AI_GENDER_OPTIONS: ReadonlyArray<{ id: OrgAiGender; label: string }> = [
  { id: "female", label: "女" },
  { id: "male", label: "男" },
  { id: "other", label: "其他" },
];

/** AI 人设表单（所有 AI 必填；客房 AI 另需房间号） */
export type OrgAiProfileForm = {
  age: string;
  gender: OrgAiGender | "";
  heightCm: string;
  personality: string;
  roomNumber: string;
};

export const ORG_EMPTY_AI_PROFILE: OrgAiProfileForm = {
  age: "",
  gender: "",
  heightCm: "",
  personality: "",
  roomNumber: "",
};

/** 校验 AI 人设；通过返回 null，否则返回中文提示 */
export function orgAiProfileError(form: OrgAiProfileForm, aiKind: OrgBranchAiKind): string | null {
  const age = Number(form.age);
  if (!form.age.trim() || !Number.isInteger(age) || age < 1 || age > 120) {
    return "请填写 AI 年龄（1–120 的整数）";
  }
  if (!form.gender) return "请选择 AI 性别";
  const height = Number(form.heightCm);
  if (!form.heightCm.trim() || !Number.isInteger(height) || height < 50 || height > 250) {
    return "请填写 AI 身高（50–250 厘米的整数）";
  }
  const personality = form.personality.trim();
  if (!personality) return "请填写 AI 性格";
  if (personality.length > 200) return "AI 性格不能超过 200 字";
  if (aiKind === "room") {
    const room = form.roomNumber.trim();
    if (!room) return "客房 AI 请填写房间号";
    if (room.length > 32) return "房间号不能超过 32 个字符";
  }
  return null;
}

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
  can_edit_ai?: boolean;
  can_delete?: boolean;
  cascade_delete?: boolean;
  /** 头像 id（真人上传 / AI 形象）；没有则为空 */
  avatar_id?: string | null;
  /** 仅 AI 账号：人设 / 房间号 / 音色 */
  ai?: OrgManagedAi | null;
};

export type OrgManagedAi = {
  ai_instance_id: string;
  kind: OrgBranchAiKind | string;
  voice_speaker: string | null;
  age: number | null;
  gender: string | null;
  height_cm: number | null;
  personality: string | null;
  room_number: string | null;
  /** 已生成的人设形象 id；没有则为空 */
  avatar_id?: string | null;
};

/** 把后端 AI 数据转成可编辑表单（缺失项留空，保存时会被校验提示补全） */
export function orgAiProfileFormFromAi(ai: OrgManagedAi | null | undefined): OrgAiProfileForm {
  const gender = ai?.gender;
  return {
    age: ai?.age != null ? String(ai.age) : "",
    gender: gender === "female" || gender === "male" || gender === "other" ? gender : "",
    heightCm: ai?.height_cm != null ? String(ai.height_cm) : "",
    personality: ai?.personality ?? "",
    roomNumber: ai?.room_number ?? "",
  };
}

/** AI 账号一行摘要：类型 · 房间 · 年龄 · 性别 · 身高 · 性格 */
export function orgAiSummary(ai: OrgManagedAi | null | undefined): string | null {
  if (!ai) return null;
  const kind = ORG_BRANCH_AI_KIND_OPTIONS.find((item) => item.id === ai.kind)?.shortLabel ?? "AI";
  const gender = ORG_AI_GENDER_OPTIONS.find((item) => item.id === ai.gender)?.label;
  const parts = [
    kind,
    ai.kind === "room" ? (ai.room_number ? `房 ${ai.room_number}` : "未绑房") : null,
    ai.age != null ? `${ai.age} 岁` : null,
    gender ?? null,
    ai.height_cm != null ? `${ai.height_cm}cm` : null,
    ai.personality?.trim() || null,
  ];
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}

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
  avatarId: string | null;
  canResetPassword: boolean;
  canResetCredentials: boolean;
  canEditAi: boolean;
  canDelete: boolean;
  /** AI 账号的人设摘要；非 AI 为 null */
  aiSummary: string | null;
  /** 没有任何可用操作 = 当前账号 / 上级账号 */
  noActions: boolean;
};

export function toAccountRowView(item: OrgManagedAccount): AccountRowView {
  const canResetPassword = Boolean(item.can_reset_password);
  const canResetCredentials = Boolean(item.can_reset_credentials);
  const canEditAi = Boolean(item.can_edit_ai);
  const canDelete = Boolean(item.can_delete);
  return {
    id: item.id,
    account: item,
    title: `${item.display_name} · ${roleLabel(item.role)}`,
    subtitle: `${item.login_name ?? "—"} · ${item.status}`,
    avatar: avatarText(item.display_name, "账"),
    avatarId: item.avatar_id ?? item.ai?.avatar_id ?? null,
    canResetPassword,
    canResetCredentials,
    canEditAi,
    canDelete,
    aiSummary: item.role === "ai" ? orgAiSummary(item.ai) : null,
    noActions: !canResetPassword && !canResetCredentials && !canEditAi && !canDelete,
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
