import { useEffect, useState } from "react";
import { consumeLocaleResume, peekLocaleResume, t, tk } from "../../i18n";
import { formatDateTime, roleLabel, serviceLabel, statusLabel } from "../../labels";
import type { Session } from "../../session";
import type { ChatRecycleChat, ChatTask } from "../../chat/types";
import { useArchive } from "../../chat/useArchive";

export type SettingsView =
  | "menu"
  | "personal"
  | "home"
  | "org"
  | "rooms"
  | "policy"
  | "finance"
  | "billing"
  | "tokenUsage"
  | "tokenLimits"
  | "guestMicIdle"
  | "branchTimezone"
  | "recycle"
  | "completed";

export type SettingsMenuItem = {
  id: Exclude<SettingsView, "menu">;
  title: string;
  /** 无副标题时为 null */
  subtitle: string | null;
};

function sessionRoleNeedsBranch(role: string, activeRegion: string): boolean {
  return (role === "hotel_owner" || role === "hotel_vp") && activeRegion === "all";
}

/** 设置菜单顺序与角色可见规则（网页/移动共用，只此一份） */
export function settingsMenuItems(role: string, activeRegion = "all"): SettingsMenuItem[] {
  const isOwner = role === "hotel_owner";
  const isVp = role === "hotel_vp";
  const isOwnerOrBranch = isOwner || isVp || role === "branch_admin";
  const items: SettingsMenuItem[] = [
    { id: "personal", title: t(SETTINGS_VIEW_TITLE.personal), subtitle: t("界面语言 · 头像 · 修改登录密码") },
    { id: "home", title: t(SETTINGS_VIEW_TITLE.home), subtitle: null },
  ];
  if (isOwnerOrBranch) {
    items.push({
      id: "org",
      title: t(SETTINGS_VIEW_TITLE.org),
      subtitle:
        isOwner && activeRegion !== "all"
          ? t("本分店账号 · 生成服务员/前台/AI")
          : isOwner
            ? t("全局账号 · 生成酒店经理")
            : t("账号列表 · 生成下级"),
    });
    items.push({ id: "rooms", title: t(SETTINGS_VIEW_TITLE.rooms), subtitle: null });
    items.push({
      id: "policy",
      title: t(SETTINGS_VIEW_TITLE.policy),
      subtitle: isVp
        ? t("类目与规矩 · 副总知识库（承老板，管下级）")
        : t("服务类目 · 禁止类目 · 酒店规矩 · 本店信息知识库"),
    });
  }
  if (isOwner) items.push({ id: "finance", title: t(SETTINGS_VIEW_TITLE.finance), subtitle: null });
  if (isOwner) items.push({ id: "billing", title: t(SETTINGS_VIEW_TITLE.billing), subtitle: t("订阅、按量或综合付费") });
  if (isOwnerOrBranch) {
    items.push({
      id: "tokenUsage",
      title: t(SETTINGS_VIEW_TITLE.tokenUsage),
      subtitle: isOwner
        ? activeRegion !== "all"
          ? t("本分店各 AI 与整体调用量")
          : t("全酒店总量 · 进入分店后与经理相同")
        : isVp
          ? activeRegion !== "all"
            ? t("本分店各 AI 与整体调用量")
            : t("管辖区域用量 · 进入分店后与经理相同")
          : t("各 AI 与本分店整体调用量"),
    });
    items.push({
      id: "tokenLimits",
      title: t(SETTINGS_VIEW_TITLE.tokenLimits),
      subtitle: t("客房 / 前台 / 播报三类 · 每个 AI 每日封顶 · 取三者最小值"),
    });
    items.push({
      id: "guestMicIdle",
      title: t(SETTINGS_VIEW_TITLE.guestMicIdle),
      subtitle:
        sessionRoleNeedsBranch(role, activeRegion)
          ? t("进入分店后与经理相同")
          : t("默认 5 秒 · 开麦后没有识别到有效语音就关麦"),
    });
    items.push({
      id: "branchTimezone",
      title: t(SETTINGS_VIEW_TITLE.branchTimezone),
      subtitle:
        sessionRoleNeedsBranch(role, activeRegion)
          ? t("进入分店后与经理相同")
          : t("AI 报时 · 每日 Token · 营业时段按酒店当地时间"),
    });
  }
  items.push({ id: "recycle", title: t(SETTINGS_VIEW_TITLE.recycle), subtitle: t("退房归档 · 只读 · 满月清除") });
  items.push({
    id: "completed",
    title: t(SETTINGS_VIEW_TITLE.completed),
    subtitle:
      role === "staff" ? t("本分店近一个月") : role === "branch_admin" ? t("本分店全部") : t("全店统计 · 可清除"),
  });
  return items;
}

export const SETTINGS_VIEW_TITLE: Record<Exclude<SettingsView, "menu">, string> = {
  personal: tk("个人设置"),
  home: tk("工作台概览"),
  org: tk("组织与账号"),
  rooms: tk("房间与设备"),
  policy: tk("本店特色"),
  finance: tk("积分与余额"),
  billing: tk("订阅与付费"),
  tokenUsage: tk("Token 用量"),
  tokenLimits: tk("每日 Token 上限"),
  guestMicIdle: tk("自动关麦时间"),
  branchTimezone: tk("分店时区"),
  recycle: tk("回收站"),
  completed: tk("已完成内容库"),
};

export type ArchiveTaskItem = {
  id: string;
  title: string;
  statusText: string;
  /** 来源 AI / 时间 / 分店 等元信息，已过滤空值 */
  meta: string[];
  summary: string | null;
};

export type RecycleChatItem = {
  id: string;
  previewText: string;
  meta: string[];
};

function toRecycleChatItem(chat: ChatRecycleChat): RecycleChatItem {
  const meta: string[] = [];
  const at = formatDateTime(chat.recycled_at);
  if (at) meta.push(at);
  if (chat.branch_name) meta.push(chat.branch_name);
  return {
    id: chat.id,
    previewText: chat.preview.map((p) => p.body).join(" / ") || t("（无预览）"),
    meta,
  };
}

function toTaskItem(task: ChatTask): ArchiveTaskItem {
  const meta: string[] = [];
  if (task.source_ai_name) meta.push(task.source_ai_name);
  const created = formatDateTime(task.created_at);
  if (created) meta.push(created);
  if (task.branch_name) meta.push(task.branch_name);
  return {
    id: task.id,
    title: task.room_number
      ? [serviceLabel(task.service_code), t("房 {room}", { room: task.room_number })].join(" · ")
      : serviceLabel(task.service_code),
    statusText: statusLabel(task.status),
    meta,
    summary: task.summary ? task.summary : null,
  };
}

export type SettingsMenuState = {
  title: string;
  subtitle: string;
  items: SettingsMenuItem[];
  /** 员工专属提示；其余角色为 null */
  footerHint: string | null;
  view: SettingsView;
  /** 当前子页标题（menu 时为空串） */
  viewTitle: string;
  open: (view: Exclude<SettingsView, "menu">) => void;
  back: () => void;
  // 回收站
  recycleDescription: string;
  recycleChats: RecycleChatItem[];
  recycleTasks: ArchiveTaskItem[];
  recycleEmptyText: string | null;
  // 已完成库
  completedDescription: string;
  completedTasks: ArchiveTaskItem[];
  completedEmptyText: string | null;
  canPurge: boolean;
  /** 清除按钮不可点（处理中或没有内容） */
  purgeDisabled: boolean;
  purging: boolean;
  purgeCompleted: () => Promise<void>;
  archiveLoading: boolean;
  archiveError: string | null;
};

/**
 * 设置菜单：菜单项/角色可见规则、子页切换、回收站与已完成内容库（含清除）。
 * activeRegion 为微信工作台当前选中的分店（"all" = 全部）。
 */
export function useSettingsMenu(session: Session, activeRegion = "all"): SettingsMenuState {
  const [view, setView] = useState<SettingsView>(() => (peekLocaleResume() ? "personal" : "menu"));
  useEffect(() => {
    consumeLocaleResume();
  }, []);
  const archive = useArchive(session, activeRegion);
  const { role } = session;

  function open(next: Exclude<SettingsView, "menu">) {
    setView(next);
    if (next === "recycle") void archive.loadRecycle();
    if (next === "completed") void archive.loadCompleted();
  }

  function back() {
    setView("menu");
  }

  const recycleChats: RecycleChatItem[] = archive.recycleChats.map(toRecycleChatItem);
  const recycleTasks = archive.recycleTasks.map(toTaskItem);
  const completedTasks = archive.completedTasks.map(toTaskItem);
  const archiveLoading = archive.loading;
  return {
    title: t("设置"),
    subtitle: `${session.displayName} · ${roleLabel(role)}`,
    items: settingsMenuItems(role, activeRegion),
    footerHint: role === "staff" ? t("服务员可在消息里与可见人员沟通，并在任务看板处理任务。") : null,
    view,
    viewTitle: view === "menu" ? "" : t(SETTINGS_VIEW_TITLE[view]),
    open,
    back,
    recycleDescription: t("只读查看退房后的聊天与未完成任务，满一个月自动清除。"),
    recycleChats,
    recycleTasks,
    recycleEmptyText:
      !archiveLoading && recycleChats.length === 0 && recycleTasks.length === 0
        ? t("回收站为空。")
        : null,
    completedDescription:
      role === "staff"
        ? t("仅本分店近一个月。")
        : role === "branch_admin"
          ? t("本分店全部已完成任务。")
          : t("全店已完成任务，可清除。"),
    completedTasks,
    completedEmptyText: !archiveLoading && completedTasks.length === 0 ? t("暂无已完成记录。") : null,
    canPurge: archive.canPurge,
    purgeDisabled: archive.purging || completedTasks.length === 0,
    purging: archive.purging,
    purgeCompleted: archive.purgeCompleted,
    archiveLoading,
    archiveError: archive.error,
  };
}
