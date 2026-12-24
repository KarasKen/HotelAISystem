import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../client";
import { peekLocaleResume, t, tk } from "../i18n";
import { useAvatarIcons, useMyAvatar } from "../avatars";
import { avatarText, roleLabel } from "../labels";
import type { Session } from "../session";
import type { ChatContactMode, ChatTab, ChatTask } from "./types";
import { useChatConversation } from "./useChatConversation";
import { useChatInbox } from "./useChatInbox";
import { useChatPrefs } from "./useChatPrefs";
import { useChatTasks } from "./useChatTasks";
import { useAccountRealtime } from "../realtime";

export type UseChatWorkspaceOpts = {
  initialTab?: ChatTab;
};

/** 轮询周期（毫秒）：收件箱 / 任务 / 当前会话消息 */
export const CHAT_POLL_MS = 4000;

const noop = () => undefined;

const TAB_TITLE: Record<ChatTab, string> = {
  messages: tk("消息"),
  contacts: tk("通讯录"),
  tasks: tk("任务看板"),
  settings: tk("设置"),
};

/**
 * 微信式聊天工作台的全部业务逻辑。
 * 网页与移动端只负责摆放：读本 hook 返回的状态、调用返回的动作。
 */
export function useChatWorkspace(session: Session, opts: UseChatWorkspaceOpts = {}) {
  const [tab, setTab] = useState<ChatTab>(() =>
    peekLocaleResume() ? "settings" : (opts.initialTab ?? "messages"),
  );
  const [query, setQuery] = useState("");
  const [contactMode, setContactMode] = useState<ChatContactMode>("all");
  const [regionOpen, setRegionOpen] = useState(false);
  const [ownerHideAi, setOwnerHideAi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const prefs = useChatPrefs(session.accountId);
  const { region, setRegion } = prefs;
  const keyword = query.trim().toLowerCase();

  const inbox = useChatInbox({
    role: session.role,
    region,
    keyword,
    ownerHideAi,
    contactMode,
    pinnedKeys: prefs.pinnedKeys,
  });

  const onOpened = useCallback(() => setTab("messages"), []);
  const myAvatar = useMyAvatar(session);

  const convo = useChatConversation({
    session,
    people: inbox.people,
    fetchInbox: inbox.fetchInbox,
    setError,
    busy,
    setBusy,
    onOpened,
    myAvatarId: myAvatar.avatarId,
  });

  const tasks = useChatTasks({ session, region, setError });

  // 界面上出现的所有头像 id 合并成一次批量请求；没有 / 未加载的返回 null，界面回落到文字头像
  const avatarUrlOf = useAvatarIcons([
    myAvatar.avatarId,
    ...inbox.people.map((person) => person.avatar_id),
    ...inbox.sessionRows.map((row) => row.avatarId),
    ...convo.messages.map((message) => message.avatarId),
    ...tasks.pagedTasks.map((row) => row.aiAvatarId),
  ]);

  const conversationId = convo.chat?.conversation_id ?? null;

  // 轮询：收件箱 + 任务 + 当前会话消息；会话/区域/令牌变化时立即重拉一次
  const pollRef = useRef<() => void>(noop);
  pollRef.current = () => {
    convo.refreshInbox().catch(noop);
    tasks.loadTasks().catch(noop);
    if (conversationId) convo.refreshMessages(conversationId).catch(noop);
  };
  useEffect(() => {
    convo.refreshInbox().catch((err: unknown) => setError(errorMessage(err, t("加载失败"))));
    tasks.loadTasks().catch(noop);
    const timer = setInterval(() => pollRef.current(), CHAT_POLL_MS);
    return () => clearInterval(timer);
    // 只在令牌/会话/区域变化时重建；函数经 pollRef 取最新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.accessToken, conversationId, region]);

  useAccountRealtime(session, (event) => {
    if (event.type !== "chat.message.created" && event.type !== "realtime.connected") return;
    pollRef.current();
  });

  // 当前区域对应的分店已不存在 → 回到全局
  const hasInbox = inbox.inbox !== null;
  const branchIds = inbox.branches;
  useEffect(() => {
    if (!hasInbox || region === "all") return;
    if (!branchIds.some((branch) => branch.branch_id === region)) setRegion("all");
  }, [hasInbox, branchIds, region, setRegion]);

  const chooseRegion = useCallback(
    (next: string) => {
      setRegion(next);
      tasks.resetPage();
      setRegionOpen(false);
      convo.closeChat();
      tasks.loadTasks(next).catch(noop);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setRegion, tasks.resetPage, tasks.loadTasks, convo.closeChat],
  );

  const toggleRegionMenu = useCallback(() => setRegionOpen((open) => !open), []);

  const regionOptions = useMemo(
    () => [
      { id: "all", label: t("全局"), active: region === "all" },
      ...inbox.branches.map((branch) => ({
        id: branch.branch_id,
        label: branch.display_name,
        active: region === branch.branch_id,
      })),
    ],
    [inbox.branches, region],
  );

  /** 切换底部/侧栏页签；closeChat=true 时同时关闭当前会话（窄屏底栏） */
  const selectTab = useCallback(
    (next: ChatTab, selectOpts?: { closeChat?: boolean }) => {
      setTab(next);
      if (selectOpts?.closeChat) convo.closeChat();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [convo.closeChat],
  );

  /** 任务动作后同步刷新当前会话里的任务列表 */
  const actOnTask = useCallback(
    async (task: ChatTask, action: string) => {
      await tasks.act(task, action);
      await convo.reloadContext().catch(noop);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks.act, convo.reloadContext],
  );

  const chatOpen = convo.chat !== null && tab === "messages";

  return {
    // —— 全局 ——
    tab,
    selectTab,
    listTitle: t(TAB_TITLE[tab]),
    searchPlaceholder: tab === "messages" ? t("搜索会话、群和人员") : t("搜索人员"),
    showSearch: tab === "messages" || tab === "contacts",
    error: error ?? tasks.archiveError,
    setError,
    busy,
    meText: avatarText(session.displayName),
    /** 我自己的头像图 */
    meAvatarUrl: avatarUrlOf(myAvatar.avatarId),
    /** 头像 id → 头像图地址（没有则 null，用文字头像） */
    avatarUrlOf,
    roleText: roleLabel(session.role),
    isOwner: session.role === "hotel_owner" || session.role === "hotel_vp",
    chatOpen,

    // —— 区域 ——
    region,
    regionLabel: inbox.regionLabel,
    regionOpen,
    toggleRegionMenu,
    regionOptions,
    chooseRegion,

    // —— 会话列表 / 通讯录 ——
    query,
    setQuery,
    ownerHideAi,
    setOwnerHideAi,
    contactMode,
    setContactMode,
    sessions: inbox.sessionRows,
    groups: inbox.groupRows,
    contactGroups: inbox.contactGroups,
    unreadTotal: inbox.unreadTotal,
    unreadBadge: inbox.unreadBadge,
    pinnedKeys: prefs.pinnedKeys,
    togglePin: prefs.togglePin,
    openSession: convo.openSession,
    openPerson: convo.openPerson,

    // —— 当前会话 ——
    chat: convo.chat,
    chatHeader: convo.header,
    messages: convo.messages,
    draft: convo.draft,
    setDraft: convo.setDraft,
    submitDraft: convo.submitDraft,
    canSubmitDraft: convo.canSubmitDraft,
    canRecordVoice: convo.canRecordVoice,
    sendMessage: convo.sendMessage,
    sendVoice: convo.sendVoice,
    closeChat: convo.closeChat,
    relatedTasks: convo.related,
    sendTaskCard: convo.sendTaskCard,
    stayCommands: convo.stayCommands,
    openStay: convo.openStay,
    checkoutStay: convo.checkoutStay,
    cancelCheckout: convo.cancelCheckout,
    translateMessage: convo.translateMessage,
    transcribeVoice: convo.transcribeVoice,

    // —— 任务看板 ——
    taskFilter: tasks.taskFilter,
    taskFilters: tasks.taskFilters,
    selectTaskFilter: tasks.selectTaskFilter,
    archiveReadOnly: tasks.archiveReadOnly,
    taskFilterHint: tasks.filterHint,
    pagedTasks: tasks.pagedTasks,
    visibleTaskCount: tasks.visibleTaskCount,
    tasksLoading: tasks.tasksLoading,
    pager: tasks.pager,
    openTaskCount: tasks.openTaskCount,
    openTaskBadge: tasks.openTaskBadge,
    actOnTask,
    /** 回收站筛选下额外展示的只读聊天 */
    recycleChats: tasks.recycleChats,
  };
}

export type ChatWorkspace = ReturnType<typeof useChatWorkspace>;
