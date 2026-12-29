/** 组织 / 账号管理：纯规则与类型（角色可见/可建、排序、分组、过滤、分页、音色选项）。 */
import { t, tk } from "../../i18n";
import { avatarText, isPlatformRole, roleLabel } from "../../labels";
import type { Session } from "../../session";
import type { OrgAiVoice, OrgAiVoiceGender } from "./aiVoices";

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 账号列表每页大致人数预算（整组装页，不拆散顶层分组） */
export const ACCOUNT_PAGE_SIZE = 20;

/** 酒店账号排序权重：越小越靠前，未知角色垫底 */
export const ACCOUNT_ROLE_RANK: Record<string, number> = {
  hotel_owner: 0,
  hotel_vp: 1,
  branch_admin: 2,
  front_desk: 3,
  staff: 4,
  ai: 5,
};

/** 新建密码最短位数（提示文案用；最终以服务端校验为准） */
export const ACCOUNT_PASSWORD_MIN_LENGTH = 6;

/** 创建账号时设置初始密码的校验：长度 + 二次确认一致；通过返回 null */
export function orgPasswordError(password: string, confirmPassword: string): string | null {
  if (password.length < ACCOUNT_PASSWORD_MIN_LENGTH) {
    return t("初始密码至少 {n} 位", { n: ACCOUNT_PASSWORD_MIN_LENGTH });
  }
  if (password !== confirmPassword) return t("两次输入的密码不一致，请重新确认");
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
  if (!id) return t("未设置");
  const voice = voices.find((item) => item.id === id);
  if (!voice) return loaded ? t("{id}（已下线，请重选）", { id }) : id;
  return id === ORG_DEFAULT_AI_VOICE_SPEAKER_ID ? t("{label}（默认）", { label: voice.label }) : voice.label;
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
  { id: "staff", label: tk("服务员"), shortLabel: tk("服务员") },
  { id: "front_desk", label: tk("前台"), shortLabel: tk("前台") },
  { id: "ai", label: tk("AI 账号"), shortLabel: "AI" },
];

export const ORG_BRANCH_AI_KIND_OPTIONS: ReadonlyArray<{
  id: OrgBranchAiKind;
  label: string;
  shortLabel: string;
}> = [
  { id: "room", label: tk("客房 AI（可建客房任务）"), shortLabel: tk("客房") },
  { id: "front_desk", label: tk("前台 AI（接待介绍，不建客房任务）"), shortLabel: tk("前台AI") },
  { id: "broadcast", label: tk("播报 AI（新任务语音提示两遍）"), shortLabel: tk("播报") },
];

export type OrgAiGender = "female" | "male" | "other";

export const ORG_AI_GENDER_OPTIONS: ReadonlyArray<{ id: OrgAiGender; label: string }> = [
  { id: "female", label: tk("女") },
  { id: "male", label: tk("男") },
  { id: "other", label: tk("其他") },
];

/** 上面几张选项表的 label / shortLabel 是 tk() 原文，交给 UI 前在这里翻译 */
export function orgLocalizedOptions<T extends { label: string; shortLabel?: string }>(
  options: ReadonlyArray<T>,
): T[] {
  return options.map((item) => ({
    ...item,
    label: t(item.label),
    ...(item.shortLabel !== undefined ? { shortLabel: t(item.shortLabel) } : {}),
  }));
}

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
    return t("请填写 AI 年龄（1–120 的整数）");
  }
  if (!form.gender) return t("请选择 AI 性别");
  const height = Number(form.heightCm);
  if (!form.heightCm.trim() || !Number.isInteger(height) || height < 50 || height > 250) {
    return t("请填写 AI 身高（50–250 厘米的整数）");
  }
  const personality = form.personality.trim();
  if (!personality) return t("请填写 AI 性格");
  if (personality.length > 200) return t("AI 性格不能超过 200 字");
  if (aiKind === "room") {
    const room = form.roomNumber.trim();
    if (!room) return t("客房 AI 请填写房间号");
    if (room.length > 32) return t("房间号不能超过 32 个字符");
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
  /** 老板编辑副总管辖 / 经理归属副总 */
  can_edit_org?: boolean;
  can_delete?: boolean;
  cascade_delete?: boolean;
  /** 头像 id（真人上传 / AI 形象）；没有则为空 */
  avatar_id?: string | null;
  /** 当前是否在线。缺省按在线，避免旧接口误标。 */
  online?: boolean;
  /** 经理所属副总（分店 managed_by） */
  managed_by_account_id?: string | null;
  managed_by_display_name?: string | null;
  /** 副总管辖的分店（可为空） */
  managed_branches?: Array<{ branch_id: string; display_name: string }> | null;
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
  const kindShort = ORG_BRANCH_AI_KIND_OPTIONS.find((item) => item.id === ai.kind)?.shortLabel;
  const gender = ORG_AI_GENDER_OPTIONS.find((item) => item.id === ai.gender)?.label;
  const parts = [
    kindShort ? t(kindShort) : "AI",
    ai.kind === "room" ? (ai.room_number ? t("房 {room}", { room: ai.room_number }) : t("未绑房")) : null,
    ai.age != null ? t("{age} 岁", { age: ai.age }) : null,
    gender ? t(gender) : null,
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
  const isVp = session.role === "hotel_vp";
  const elevated = isOwner || isVp;
  const ownerInBranch = elevated && region !== "all";
  const isBranchAdmin = session.role === "branch_admin";
  const createHint =
    isBranchAdmin || ownerInBranch
      ? t("生成服务员 / 前台 / AI")
      : isOwner
        ? t("生成副总 / 酒店经理")
        : isVp
          ? t("生成酒店经理")
          : t("生成账号");
  const headline = [
    session.displayName,
    roleLabel(session.role),
    ownerInBranch ? t("分店模式") : elevated ? t("全局") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    isPlatform: isPlatformRole(session.role),
    region,
    ownerInBranch,
    lockedBranchId: ownerInBranch ? region : undefined,
    showHotelSetup: elevated && !ownerInBranch,
    showBranchCreate: isBranchAdmin || ownerInBranch,
    headline,
    // 账号列表始终全酒店；分店模式只影响「生成账号」目标分店
    listHint: t("删除 · 重置密码 · 重置账号"),
    createHint,
  };
}

// ---------------------------------------------------------------------------
// 账号列表：分组 / 排序 / 过滤 / 分页
// ---------------------------------------------------------------------------

export function accountGroupKey(item: OrgManagedAccount): string {
  return item.branch_display_name?.trim() || (item.role === "hotel_owner" ? t("酒店本部") : t("未分店"));
}

/** 组内排序：角色权重 → 姓名 */
export function sortAccountsInGroup(rows: OrgManagedAccount[]): OrgManagedAccount[] {
  return rows.slice().sort((a, b) => {
    const ra = ACCOUNT_ROLE_RANK[a.role] ?? 9;
    const rb = ACCOUNT_ROLE_RANK[b.role] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.display_name.localeCompare(b.display_name, "zh-CN");
  });
}

/** @deprecated 保留给旧调用；新列表用 buildAccountOrgGroups */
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
      item.managed_by_display_name ?? "",
      ...(item.managed_branches ?? []).map((b) => b.display_name),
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

/** 顶层分组下的分区子组：副总 → 分区 → 下属 */
export type OrgAccountBranchGroupSpec = {
  key: string;
  title: string;
  accounts: OrgManagedAccount[];
};

/**
 * 顶层分组：
 * 1. 无管辖副总
 * 2. 各有管辖副总（其下再按分区挂下属）
 * 3. 未归属副总（有分店但未划给副总）
 * 4. 酒店本部（老板等）
 */
export type OrgAccountTopGroupSpec = {
  key: string;
  title: string;
  accounts: OrgManagedAccount[];
  children: OrgAccountBranchGroupSpec[];
};

export function countGroupAccounts(group: OrgAccountTopGroupSpec): number {
  return group.accounts.length + group.children.reduce((sum, child) => sum + child.accounts.length, 0);
}

function vpHasScope(vp: OrgManagedAccount, rows: OrgManagedAccount[]): boolean {
  if ((vp.managed_branches?.length ?? 0) > 0) return true;
  return rows.some((row) => row.managed_by_account_id === vp.id);
}

/** 老板全酒店视角：无管辖副总优先，再 副总 → 分区 → 下属 */
export function buildAccountOrgGroups(rows: OrgManagedAccount[]): OrgAccountTopGroupSpec[] {
  const vps = rows.filter((row) => row.role === "hotel_vp");
  const scopedVps = sortAccountsInGroup(vps.filter((vp) => vpHasScope(vp, rows)));
  const unscopedVps = sortAccountsInGroup(vps.filter((vp) => !vpHasScope(vp, rows)));
  const scopedVpIds = new Set(scopedVps.map((vp) => vp.id));

  const placed = new Set<string>();
  for (const vp of vps) placed.add(vp.id);

  const groups: OrgAccountTopGroupSpec[] = [];

  if (unscopedVps.length) {
    groups.push({
      key: "vp:unscoped",
      title: t("无管辖副总"),
      accounts: unscopedVps,
      children: [],
    });
  }

  for (const vp of scopedVps) {
    const branchMap = new Map<string, OrgAccountBranchGroupSpec>();
    for (const branch of vp.managed_branches ?? []) {
      branchMap.set(branch.branch_id, {
        key: `vp:${vp.id}:branch:${branch.branch_id}`,
        title: branch.display_name,
        accounts: [],
      });
    }
    for (const row of rows) {
      if (row.id === vp.id) continue;
      if (row.role === "hotel_vp" || row.role === "hotel_owner") continue;
      if (placed.has(row.id) || !row.branch_id) continue;
      const listedOnVp =
        row.managed_by_account_id === vp.id ||
        (!row.managed_by_account_id &&
          (vp.managed_branches ?? []).some((b) => b.branch_id === row.branch_id));
      if (!listedOnVp) continue;
      const title = row.branch_display_name?.trim() || t("未命名分区");
      const key = `vp:${vp.id}:branch:${row.branch_id}`;
      const child = branchMap.get(row.branch_id) ?? {
        key,
        title,
        accounts: [],
      };
      child.accounts.push(row);
      branchMap.set(row.branch_id, child);
      placed.add(row.id);
    }
    const children = [...branchMap.values()]
      .map((child) => ({ ...child, accounts: sortAccountsInGroup(child.accounts) }))
      .sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
    groups.push({
      key: `vp:${vp.id}`,
      title: t("副总 · {name}", { name: vp.display_name }),
      accounts: [vp],
      children,
    });
  }

  const orphanBranchMap = new Map<string, OrgAccountBranchGroupSpec>();
  const headquarters: OrgManagedAccount[] = [];
  const leftovers: OrgManagedAccount[] = [];
  for (const row of rows) {
    if (placed.has(row.id)) continue;
    if (row.role === "hotel_owner" || !row.branch_id) {
      headquarters.push(row);
      placed.add(row.id);
      continue;
    }
    // 已挂副总但前面没命中的：补进该副总分区，绝不丢弃
    if (row.managed_by_account_id && scopedVpIds.has(row.managed_by_account_id)) {
      const vpGroup = groups.find((g) => g.key === `vp:${row.managed_by_account_id}`);
      if (vpGroup) {
        const title = row.branch_display_name?.trim() || t("未命名分区");
        const key = `vp:${row.managed_by_account_id}:branch:${row.branch_id}`;
        let child = vpGroup.children.find((c) => c.key === key);
        if (!child) {
          child = { key, title, accounts: [] };
          vpGroup.children.push(child);
        }
        child.accounts.push(row);
        child.accounts = sortAccountsInGroup(child.accounts);
        placed.add(row.id);
        continue;
      }
    }
    const title = row.branch_display_name?.trim() || t("未命名分区");
    const key = `orphan:branch:${row.branch_id}`;
    const child = orphanBranchMap.get(row.branch_id) ?? { key, title, accounts: [] };
    child.accounts.push(row);
    orphanBranchMap.set(row.branch_id, child);
    placed.add(row.id);
  }
  if (orphanBranchMap.size) {
    groups.push({
      key: "vp:orphan",
      title: t("未划归副总的分区"),
      accounts: [],
      children: [...orphanBranchMap.values()]
        .map((child) => ({ ...child, accounts: sortAccountsInGroup(child.accounts) }))
        .sort((a, b) => a.title.localeCompare(b.title, "zh-CN")),
    });
  }
  if (headquarters.length) {
    groups.push({
      key: "hq",
      title: t("酒店本部"),
      accounts: sortAccountsInGroup(headquarters),
      children: [],
    });
  }
  for (const row of rows) {
    if (!placed.has(row.id)) leftovers.push(row);
  }
  if (leftovers.length) {
    groups.push({
      key: "other",
      title: t("其他"),
      accounts: sortAccountsInGroup(leftovers),
      children: [],
    });
  }

  return groups;
}

/** 分店锁定模式：仍按分店名单层分组 */
export function buildAccountBranchFlatGroups(rows: OrgManagedAccount[]): OrgAccountTopGroupSpec[] {
  return groupAccountsByBranch(sortManagedAccounts(rows)).map(([key, accounts]) => ({
    key: `branch:${key}`,
    title: key,
    accounts: sortAccountsInGroup(accounts),
    children: [],
  }));
}

/**
 * 酒店经理视角：不套副总层级，写清「归谁」——本店经理名下的下属。
 */
export function buildAccountManagerGroups(
  rows: OrgManagedAccount[],
  manager: { displayName: string; branchName?: string | null },
): OrgAccountTopGroupSpec[] {
  if (!rows.length) return [];
  const branchName =
    manager.branchName?.trim() ||
    rows.find((row) => row.branch_display_name?.trim())?.branch_display_name?.trim() ||
    t("本店");
  return [
    {
      key: "manager:own",
      title: t("归 {name} · {branch}", { name: manager.displayName, branch: branchName }),
      accounts: sortAccountsInGroup(rows),
      children: [],
    },
  ];
}

/** 按人数预算整组装页，避免一页只剩一个折叠标题、大片空白 */
export function paginateAccountGroups(
  groups: OrgAccountTopGroupSpec[],
  page: number,
  budget = ACCOUNT_PAGE_SIZE,
): { pageGroups: OrgAccountTopGroupSpec[]; totalPages: number; currentPage: number; totalCount: number } {
  const totalCount = groups.reduce((sum, group) => sum + countGroupAccounts(group), 0);
  const pages: OrgAccountTopGroupSpec[][] = [];
  let bucket: OrgAccountTopGroupSpec[] = [];
  let used = 0;
  for (const group of groups) {
    const n = Math.max(1, countGroupAccounts(group));
    if (bucket.length > 0 && used + n > budget) {
      pages.push(bucket);
      bucket = [];
      used = 0;
    }
    bucket.push(group);
    used += n;
  }
  if (bucket.length) pages.push(bucket);
  if (!pages.length) pages.push([]);
  const totalPages = pages.length;
  const currentPage = Math.min(Math.max(1, page), totalPages);
  return {
    pageGroups: pages[currentPage - 1] ?? [],
    totalPages,
    currentPage,
    totalCount,
  };
}

/** 列表行渲染所需字段（UI 只读，不再自己做文案/权限判断） */
export type AccountRowView = {
  id: string;
  account: OrgManagedAccount;
  title: string;
  subtitle: string;
  avatar: string;
  avatarId: string | null;
  /** 不在线时为 true。在线保持原样。 */
  offline: boolean;
  canResetPassword: boolean;
  canResetCredentials: boolean;
  canEditAi: boolean;
  canEditOrg: boolean;
  /** 列表行是否显示「编辑」（AI 或副总/经理组织编辑） */
  canEdit: boolean;
  canDelete: boolean;
  /** AI 账号的人设摘要；非 AI 为 null */
  aiSummary: string | null;
  /** 没有任何可用操作 = 当前账号 / 上级账号 */
  noActions: boolean;
  /** 副总/经理：重置与删除挪到编辑二级页，列表只留编辑 */
  actionsInEditor: boolean;
};

export function toAccountRowView(item: OrgManagedAccount): AccountRowView {
  const canResetPassword = Boolean(item.can_reset_password);
  const canResetCredentials = Boolean(item.can_reset_credentials);
  const canEditAi = Boolean(item.can_edit_ai);
  const canEditOrg = Boolean(item.can_edit_org);
  const canEdit = canEditAi || canEditOrg;
  const canDelete = Boolean(item.can_delete);
  const actionsInEditor = canEditOrg;
  return {
    id: item.id,
    account: item,
    title: `${item.display_name} · ${roleLabel(item.role)}`,
    subtitle: [
      item.login_name ?? "—",
      item.status,
      item.role === "branch_admin" && item.managed_by_display_name
        ? t("归属副总 {name}", { name: item.managed_by_display_name })
        : null,
    ]
      .filter((part) => part !== null)
      .join(" · "),
    avatar: avatarText(item.display_name, t("账")),
    avatarId: item.avatar_id ?? item.ai?.avatar_id ?? null,
    offline: item.online === false,
    canResetPassword,
    canResetCredentials,
    canEditAi,
    canEditOrg,
    canEdit,
    canDelete,
    aiSummary: item.role === "ai" ? orgAiSummary(item.ai) : null,
    noActions: !canResetPassword && !canResetCredentials && !canEdit && !canDelete,
    actionsInEditor,
  };
}

/** 删除酒店经理（或后端标注级联）需要第三次确认 */
export function accountNeedsCascadeConfirm(row: OrgManagedAccount): boolean {
  return row.role === "branch_admin" || Boolean(row.cascade_delete);
}

export function orgAccountListDescription(
  session: Session,
  branchLocked: boolean,
): string {
  if (session.role === "branch_admin") {
    return t("本店下属按归属展示；可搜索、翻页，并管理由你创建的账号。");
  }
  return branchLocked
    ? t("当前仅显示本分店账号，可搜索、翻页并管理。")
    : t("无管辖副总优先；其余按 副总 → 分区 → 下属 展开。可搜索、翻页并管理。");
}

/** 酒店经理账号列表的额外提示 */
export function orgAccountListExtraNote(session: Session): string | null {
  return session.role === "branch_admin" ? t("仅显示本分店且由你创建的账号。") : null;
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
  if (session.role === "system_admin") return t("可创建运营管理员，并重置其密码与登录账号。");
  if (session.role === "ops_admin") return t("可创建自己的子运营管理员，并重置密码或删除。");
  return t("子运营不能新增子运营，也不能修改上级账号。");
}

// ---------------------------------------------------------------------------
// 创建成功文案
// ---------------------------------------------------------------------------

export function orgBranchCreateSuccessText(role: OrgBranchCreateRole, aiKind: OrgBranchAiKind): string {
  if (role === "ai") {
    return aiKind === "front_desk"
      ? t("前台 AI 账号已生成")
      : aiKind === "broadcast"
        ? t("播报 AI 账号已生成")
        : t("客房 AI 账号已生成");
  }
  return role === "front_desk" ? t("前台账号已生成") : t("服务员账号已生成");
}
