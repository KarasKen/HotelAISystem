import { t, tk } from "../i18n";
import {
  aiRoleLabel,
  avatarText,
  formatDateTime,
  formatTime,
  roleLabel,
  serviceLabel,
  statusLabel,
  systemText,
} from "../labels";
import type {
  ChatPerson,
  ChatTask,
  ChatInboxSession,
  ChatPersonRowView,
  ChatRecycleChat,
  ChatRecycleChatView,
  ChatSessionRowView,
  ChatTaskFilter,
  ChatTaskRowView,
} from "./types";

export const TASK_PAGE_SIZE = 10;

export const TASK_FILTERS: ReadonlyArray<{ value: ChatTaskFilter; label: string }> = [
  { value: "all", label: tk("进行中") },
  { value: "pending_accept", label: tk("待接单") },
  { value: "in_service", label: tk("服务中") },
  { value: "manual_handle", label: tk("人工处理") },
  { value: "completed_library", label: tk("已完成库") },
  { value: "recycle", label: tk("回收站") },
];

export const RECYCLE_HINT = tk("退房后未完成任务与对客聊天在此只读留存，满一个月自动清除。");

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `m_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function badgeLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function isAiSession(item: { kind?: string; role?: string }): boolean {
  return item.kind === "ai" || item.role === "ai";
}

/** 客房 AI 未开放住次时头像灰显 */
export function isStayClosedAi(item: {
  kind?: string;
  role?: string;
  ai_kind?: string | null;
  stay_open?: boolean | null;
}): boolean {
  if (!isAiSession(item)) return false;
  if ((item.ai_kind ?? "room") !== "room") return false;
  return item.stay_open === false;
}

/** 头像配色类别 */
export function roleClass(role: string): string {
  if (role === "ai") return "ai";
  if (role === "group") return "group";
  if (role === "branch_admin") return "manager";
  if (role === "staff") return "staff";
  if (role === "hotel_owner") return "owner";
  if (role === "hotel_vp") return "owner";
  return "person";
}

/** 会话列表预览：AI 通知只留摘要，避免整段占版面 */
export function previewSessionMessage(item: { kind: string; role: string; last_message: string }): string {
  const raw = item.last_message?.trim() || "";
  if (!isAiSession(item) || !raw) return raw;
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    // i18n-ignore 与服务端通知原文比较
    const matched = line.match(/^摘要[：:]\s*(.+)$/);
    if (matched?.[1]) return matched[1].trim();
  }
  // 服务端已按界面语言翻好时，预览就是摘要本身
  if (lines.length === 1) return raw.length > 48 ? `${raw.slice(0, 48)}…` : raw;
  const useful = lines.find(
    (line) =>
      !/^【/.test(line) &&
      !/^客人原话[：:]/.test(line) &&
      !/^任务编号[：:]/.test(line) &&
      !/^请安排|^请直接/.test(line),
  );
  const pick = useful || lines[0] || raw;
  return pick.length > 48 ? `${pick.slice(0, 48)}…` : pick;
}

export function findPeerPerson(
  item: { peer_account_id: string | null; peer_ai_instance_id: string | null },
  people: ChatPerson[],
): ChatPerson | undefined {
  return people.find(
    (person) =>
      (item.peer_account_id && person.account_id === item.peer_account_id) ||
      (item.peer_ai_instance_id && person.ai_instance_id === item.peer_ai_instance_id),
  );
}

export function sessionInRegion(item: ChatInboxSession, region: string, people: ChatPerson[]): boolean {
  if (region === "all") return true;
  if (item.kind === "group") {
    // i18n-ignore 与服务端群名比较
    if (item.title === "全员群" || item.title === "经理群" || item.title === "副总群") return false;
    return item.branch_id === region;
  }
  if (item.peer_account_id || item.peer_ai_instance_id) {
    const peer = findPeerPerson(item, people);
    if (peer) return peer.branch_id === region;
  }
  return item.branch_id === region;
}

export function parseStringArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function sessionRowView(item: ChatInboxSession, pinnedKeys: string[]): ChatSessionRowView {
  const userPinned = pinnedKeys.includes(item.session_key);
  const isGroup = item.kind === "group";
  return {
    key: item.session_key,
    session: item,
    title: systemText(item.title),
    isGroup,
    isAi: isAiSession(item),
    avatarText: isGroup ? t("群") : avatarText(item.title),
    avatarId: isGroup ? null : (item.avatar_id ?? null),
    roleClass: isGroup ? "group" : roleClass(item.role),
    closed: isStayClosedAi(item),
    offline: item.kind !== "group" && item.online === false,
    pinned: userPinned || item.pinned,
    userPinned,
    preview: systemText(previewSessionMessage(item)),
    timeLabel: formatTime(item.last_message_at),
    unread: item.unread_count,
    unreadLabel: badgeLabel(item.unread_count),
  };
}

export function matchSessionKeyword(item: ChatInboxSession, keyword: string): boolean {
  if (!keyword) return true;
  return [item.title, systemText(item.title), item.subtitle, item.last_message, systemText(item.last_message), item.branch_name ?? ""]
    .join(" ")
    .toLowerCase()
    .includes(keyword);
}

/** 置顶优先 → 服务端置顶 → 最近消息时间 */
export function sortSessionRows(rows: ChatSessionRowView[]): ChatSessionRowView[] {
  return [...rows].sort((a, b) => {
    if (a.userPinned !== b.userPinned) return a.userPinned ? -1 : 1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.session.last_message_at.localeCompare(a.session.last_message_at);
  });
}

export function personSubtitle(person: ChatPerson): string {
  const parts =
    person.kind === "ai"
      ? [aiRoleLabel(person.ai_kind), person.stay_open === false ? t("未开放") : ""]
      : [roleLabel(person.role)];
  if (person.branch_name) parts.push(person.branch_name);
  return parts.filter(Boolean).join(" · ");
}

export function personRowView(person: ChatPerson): ChatPersonRowView {
  const unread = person.unread_count ?? 0;
  return {
    key: person.person_id,
    person,
    name: person.display_name,
    avatarText: avatarText(person.display_name),
    avatarId: person.avatar_id ?? null,
    roleClass: roleClass(person.role),
    closed: isStayClosedAi(person),
    offline: person.online === false,
    subtitle: personSubtitle(person),
    unread,
    unreadLabel: badgeLabel(unread),
  };
}

export function matchPersonKeyword(person: ChatPerson, keyword: string): boolean {
  if (!keyword) return true;
  return [person.display_name, roleLabel(person.role), person.branch_name ?? ""]
    .join(" ")
    .toLowerCase()
    .includes(keyword);
}

export function taskRowView(task: ChatTask, canAct: boolean): ChatTaskRowView {
  const aiName = task.source_ai_name?.trim() || "";
  const room = task.room_number?.trim() || "";
  return {
    id: task.id,
    task,
    serviceName: serviceLabel(task.service_code),
    statusName: statusLabel(task.status),
    createdLabel: formatDateTime(task.created_at),
    branchName: task.branch_name ?? "",
    priority: task.priority,
    summary: task.summary ?? "",
    aiName,
    aiAvatar: avatarText(aiName || "AI"),
    aiAvatarId: task.source_ai_avatar_id ?? null,
    aiTitle: aiName || t("未记录来源 AI"),
    roomNumber: room,
    roomBadge: room || "—",
    roomLabel: room ? t("房间") : t("未绑房"),
    roomTitle: room ? t("房间 {room}", { room }) : t("未绑定房间"),
    roomMissing: !room,
    canAct,
  };
}

export function recycleChatView(row: ChatRecycleChat): ChatRecycleChatView {
  return {
    id: row.id,
    roomText: row.room_number?.trim() ? t("房 {room}", { room: row.room_number.trim() }) : "",
    timeLabel: row.recycled_at ? formatDateTime(row.recycled_at) : "",
    branchName: row.branch_name ?? "",
    previewText: row.preview.map((item) => item.body).join(" / ") || t("（无预览）"),
  };
}

/**
 * PC / 网页聊天框：回车发送。
 * Shift+回车换行；输入法组字过程中的回车不发送。
 */
export function isChatComposerSendKey(event: {
  key: string;
  shiftKey: boolean;
  isComposing?: boolean | undefined;
  keyCode?: number | undefined;
  nativeEvent?: { isComposing?: boolean | undefined; keyCode?: number | undefined };
}): boolean {
  if (event.key !== "Enter" || event.shiftKey) return false;
  const composing = event.isComposing ?? event.nativeEvent?.isComposing;
  const keyCode = event.keyCode ?? event.nativeEvent?.keyCode;
  if (composing || keyCode === 229) return false;
  return true;
}

/** 任务页码：夹到 [1, pageCount] */
export function clampPage(raw: number | string, pageCount: number): number | null {
  const parsed = typeof raw === "number" ? raw : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(Math.max(1, parsed), pageCount);
}

export function completedLibraryHint(role: string, canPurge: boolean): string {
  const staff = role === "staff";
  if (staff && canPurge) return t("已完成任务进入历史库便于统计。员工仅可见近一个月。老板可清除。");
  if (staff) return t("已完成任务进入历史库便于统计。员工仅可见近一个月。");
  if (canPurge) return t("已完成任务进入历史库便于统计。老板可清除。");
  return t("已完成任务进入历史库便于统计。");
}
