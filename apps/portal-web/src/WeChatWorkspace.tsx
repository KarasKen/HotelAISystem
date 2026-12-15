import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import {
  FinancePage,
  HomePage,
  OrgPage,
  PersonalSettingsPanel,
  RoomsPage,
} from "./App";
import { ROLE_LABEL, aiRoleLabel } from "./roles";
import type { Session } from "./session";

type Person = {
  person_id: string;
  kind: "account" | "ai";
  account_id: string | null;
  ai_instance_id: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  display_name: string;
  role: string;
  branch_id: string | null;
  branch_name: string | null;
  unread_count?: number;
};

type InboxSession = {
  session_key: string;
  kind: "direct" | "group" | "ai";
  conversation_id: string | null;
  title: string;
  subtitle: string;
  role: string;
  unread_count: number;
  pinned: boolean;
  last_message: string;
  last_message_at: string;
  peer_account_id: string | null;
  peer_ai_instance_id: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  branch_id: string | null;
  branch_name: string | null;
  open_task_count: number;
  can_send: boolean;
};

type Inbox = {
  people: Person[];
  branches: Array<{ branch_id: string; display_name: string }>;
  sessions: InboxSession[];
};

type ChatMessage = {
  message_id: string;
  sender_account_id: string | null;
  sender_display_name?: string;
  body: string;
  action: string;
  created_at: string;
};

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  version: number;
  room_id: string | null;
  branch_id?: string | null;
  branch_name?: string | null;
  source_ai_name?: string | null;
  room_number?: string | null;
  summary?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type OpenChat = {
  conversation_id: string;
  title: string;
  role: string;
  kind: string;
  can_send: boolean;
  peer_account_id?: string | null;
  peer_ai_instance_id?: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  tasks: TaskItem[];
  member_names?: string[];
};

const SERVICE_LABEL: Record<string, string> = {
  delivery: "客房送物",
  cleaning: "客房清扫",
  dining: "餐饮",
  guest_service: "客房服务",
  repair: "维修报修",
  question: "酒店咨询",
};

const STATUS_LABEL: Record<string, string> = {
  pending_confirm: "待确认",
  pending_accept: "待接单",
  in_service: "服务中",
  manual_handle: "人工处理",
  pending_review: "待评价",
  completed: "已完成",
  closed: "已关闭",
};

export function usesWeChatShell(role: string): boolean {
  return (
    role === "hotel_owner" ||
    role === "branch_admin" ||
    role === "staff" ||
    role === "front_desk"
  );
}

function avatarText(name: string): string {
  return name.trim().slice(0, 1) || "聊";
}

/** 客房 AI 未开放住次时头像灰显 */
function isStayClosedAi(item: {
  kind?: string;
  role?: string;
  ai_kind?: string | null;
  stay_open?: boolean | null;
}): boolean {
  const isAi = item.kind === "ai" || item.role === "ai";
  if (!isAi) return false;
  if ((item.ai_kind ?? "room") !== "room") return false;
  return item.stay_open === false;
}

function TaskIdentity(props: {
  sourceAiName?: string | null;
  roomNumber?: string | null;
}) {
  const aiName = props.sourceAiName?.trim() || "";
  const room = props.roomNumber?.trim();
  return (
    <>
      <span
        className="wx-task-identity"
        title={aiName || "未记录来源 AI"}
        aria-label={aiName ? `来源 ${aiName}` : "未记录来源 AI"}
      >
        <span className="wx-task-avatar">{avatarText(aiName || "AI")}</span>
        <em className="wx-task-username">{aiName || "—"}</em>
      </span>
      <span
        className={`wx-task-room-badge${room ? "" : " missing"}`}
        title={room ? `房间 ${room}` : "未绑定房间"}
      >
        <strong>{room || "—"}</strong>
        <em>{room ? "房间" : "未绑房"}</em>
      </span>
    </>
  );
}

function roleClass(role: string): string {
  if (role === "ai") return "ai";
  if (role === "group") return "group";
  if (role === "branch_admin") return "manager";
  if (role === "staff") return "staff";
  if (role === "hotel_owner") return "owner";
  return "person";
}

function isAiSession(item: { kind: string; role: string }): boolean {
  return item.kind === "ai" || item.role === "ai";
}

/** 会话列表预览：AI 通知只留摘要，避免整段占版面 */
function previewSessionMessage(item: { kind: string; role: string; last_message: string }): string {
  const raw = item.last_message?.trim() || "";
  if (!isAiSession(item) || !raw) return raw;
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    const matched = line.match(/^摘要[：:]\s*(.+)$/);
    if (matched?.[1]) return matched[1].trim();
  }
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

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function formatDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d} ${formatTime(value)}`;
}

function sessionInRegion(item: InboxSession, region: string, people: Person[]): boolean {
  if (region === "all") return true;
  if (item.kind === "group") {
    if (item.title === "全员群" || item.title === "经理群") return false;
    return item.branch_id === region;
  }
  if (item.peer_account_id || item.peer_ai_instance_id) {
    const peer = people.find(
      (person) =>
        (item.peer_account_id && person.account_id === item.peer_account_id) ||
        (item.peer_ai_instance_id && person.ai_instance_id === item.peer_ai_instance_id),
    );
    if (peer) return peer.branch_id === region;
  }
  return item.branch_id === region;
}

const OPEN_TASK_STATUS = new Set([
  "pending_confirm",
  "pending_accept",
  "in_service",
  "manual_handle",
  "pending_review",
]);

function loadPinnedKeys(accountId: string): string[] {
  try {
    const raw = window.localStorage.getItem(`hotel_pin_${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function WeChatWorkspace(props: { session: Session; onLogout: () => void }) {
  const [tab, setTab] = useState<"messages" | "contacts" | "tasks" | "settings">("messages");
  const [query, setQuery] = useState("");
  const [contactMode, setContactMode] = useState<"all" | "branch">("all");
  const [region, setRegion] = useState("all");
  const [regionOpen, setRegionOpen] = useState(false);
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => loadPinnedKeys(props.session.accountId));
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<OpenChat | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [completedTasks, setCompletedTasks] = useState<TaskItem[]>([]);
  const [recycleTasks, setRecycleTasks] = useState<TaskItem[]>([]);
  const [recycleChats, setRecycleChats] = useState<
    Array<{
      id: string;
      branch_name?: string | null;
      room_id?: string | null;
      recycled_at?: string | null;
      preview: Array<{ body: string }>;
    }>
  >([]);
  const [canPurgeCompleted, setCanPurgeCompleted] = useState(false);
  const [taskFilter, setTaskFilter] = useState("all");
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageInput, setTaskPageInput] = useState("1");
  const [ownerHideAi, setOwnerHideAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkoutArmed, setCheckoutArmed] = useState(false);
  const TASK_PAGE_SIZE = 10;
  const [settingsView, setSettingsView] = useState<
    "menu" | "personal" | "org" | "rooms" | "finance" | "home" | "recycle" | "completed"
  >("menu");

  async function loadInbox(opts?: { lockStay?: { aiInstanceId: string; stay_open: boolean } }) {
    const data = await api<Inbox>("/v1/chat/inbox", { token: props.session.accessToken });
    setInbox(data);
    setChat((prev) => {
      if (!prev?.peer_ai_instance_id) return prev;
      if (
        opts?.lockStay &&
        opts.lockStay.aiInstanceId === prev.peer_ai_instance_id
      ) {
        return { ...prev, stay_open: opts.lockStay.stay_open };
      }
      const person = data.people.find((row) => row.ai_instance_id === prev.peer_ai_instance_id);
      if (!person || person.stay_open === prev.stay_open) return prev;
      return { ...prev, stay_open: person.stay_open };
    });
  }

  function branchQuery(activeRegion = region) {
    return activeRegion !== "all"
      ? activeRegion
      : props.session.role === "hotel_owner"
        ? undefined
        : props.session.branchId ?? undefined;
  }

  async function loadTasks(activeRegion = region) {
    const data = await api<{ items: TaskItem[] }>("/v1/tasks", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: branchQuery(activeRegion),
      },
    });
    setTasks(data.items ?? []);
  }

  async function loadCompletedLibrary(activeRegion = region) {
    const data = await api<{ items: TaskItem[]; can_purge?: boolean }>("/v1/archive/completed", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: branchQuery(activeRegion),
      },
    });
    setCompletedTasks(data.items ?? []);
    setCanPurgeCompleted(Boolean(data.can_purge));
  }

  async function loadRecycleBin(activeRegion = region) {
    const data = await api<{
      conversations: Array<{
        id: string;
        branch_name?: string | null;
        room_id?: string | null;
        recycled_at?: string | null;
        preview: Array<{ body: string }>;
      }>;
      tasks: TaskItem[];
    }>("/v1/archive/recycle-bin", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: branchQuery(activeRegion),
      },
    });
    setRecycleChats(data.conversations ?? []);
    setRecycleTasks(data.tasks ?? []);
  }

  useEffect(() => {
    const saved = window.localStorage.getItem(`hotel_region_${props.session.accountId}`);
    if (saved) setRegion(saved);
    setPinnedKeys(loadPinnedKeys(props.session.accountId));
  }, [props.session.accountId]);

  function togglePin(sessionKey: string) {
    setPinnedKeys((prev) => {
      const next = prev.includes(sessionKey)
        ? prev.filter((key) => key !== sessionKey)
        : [sessionKey, ...prev];
      window.localStorage.setItem(`hotel_pin_${props.session.accountId}`, JSON.stringify(next));
      return next;
    });
  }

  useEffect(() => {
    loadInbox().catch((err: unknown) => setError(err instanceof Error ? err.message : "加载失败"));
    loadTasks().catch(() => undefined);
    const timer = window.setInterval(() => {
      loadInbox().catch(() => undefined);
      loadTasks().catch(() => undefined);
      if (chat?.conversation_id) {
        void refreshMessages(chat.conversation_id);
      }
    }, 4000);
    return () => window.clearInterval(timer);
    // Poll inbox/tasks while the workspace is open; reload when region changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.session.accessToken, chat?.conversation_id, region]);

  async function refreshMessages(conversationId: string) {
    const rows = await api<ChatMessage[]>(`/v1/chat/conversations/${conversationId}/messages`, {
      token: props.session.accessToken,
    });
    const ordered = [...rows].reverse();
    setMessages(ordered);
    const last = ordered[ordered.length - 1];
    if (last) {
      await api(`/v1/chat/conversations/${conversationId}/read`, {
        method: "POST",
        token: props.session.accessToken,
        body: { last_read_message_id: last.message_id },
      }).catch(() => undefined);
    }
  }

  async function openConversation(conversationId: string) {
    const context = await api<OpenChat>(`/v1/chat/conversations/${conversationId}/context`, {
      token: props.session.accessToken,
    });
    setChat(context);
    setTab("messages");
    await refreshMessages(conversationId);
    await loadInbox();
  }

  const canManageStay =
    props.session.role === "hotel_owner" ||
    props.session.role === "branch_admin" ||
    props.session.role === "front_desk";

  async function openStayForAi(aiInstanceId: string, title: string) {
    if (chat?.stay_open === true) {
      window.alert(`「${title}」当前已是开放状态`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{
        binding_code?: string | null;
        stay_id?: string | null;
        room_id?: string | null;
        service_open?: boolean;
      }>(`/v1/stays/by-ai/${aiInstanceId}/open`, {
        method: "POST",
        token: props.session.accessToken,
      });
      await loadInbox({ lockStay: { aiInstanceId, stay_open: true } });
      if (chat?.peer_ai_instance_id === aiInstanceId) {
        // 开房=新客人：空白会话，不上拉回收站旧聊天
        setMessages([]);
        const opened = await api<OpenChat>("/v1/chat/direct", {
          method: "POST",
          token: props.session.accessToken,
          body: {
            peer_ai_instance_id: aiInstanceId,
            ...(chat.peer_account_id ? { peer_account_id: chat.peer_account_id } : {}),
          },
        });
        setChat({
          ...opened,
          ai_kind: opened.ai_kind ?? chat.ai_kind ?? null,
          peer_ai_instance_id: opened.peer_ai_instance_id ?? aiInstanceId,
          stay_open: true,
        });
        await refreshMessages(opened.conversation_id);
      }
      const code = res.binding_code ? `\n入住码：${res.binding_code}` : "";
      window.alert(`已向「${title}」下达开放，本住从空白会话开始${code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "开放失败");
    } finally {
      setBusy(false);
    }
  }

  async function checkoutStayForAi(aiInstanceId: string, title: string) {
    if (!checkoutArmed) {
      setCheckoutArmed(true);
      return;
    }
    setCheckoutArmed(false);
    setBusy(true);
    setError(null);
    try {
      await api<{ service_open?: boolean }>(`/v1/stays/by-ai/${aiInstanceId}/checkout`, {
        method: "POST",
        token: props.session.accessToken,
      });
      await loadInbox({ lockStay: { aiInstanceId, stay_open: false } });
      setMessages([]);
      setChat((prev) => (prev ? { ...prev, stay_open: false, tasks: [] } : prev));
      window.alert(`「${title}」退房完成：已关闭服务，任务与聊天已归档`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "退房失败";
      setError(message);
      window.alert(`退房失败：${message}`);
    } finally {
      setBusy(false);
    }
  }

  async function openPerson(person: Person) {
    setError(null);
    try {
      const opened = await api<OpenChat>("/v1/chat/direct", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          ...(person.account_id ? { peer_account_id: person.account_id } : {}),
          ...(person.ai_instance_id ? { peer_ai_instance_id: person.ai_instance_id } : {}),
        },
      });
      setChat({
        ...opened,
        ai_kind: opened.ai_kind ?? person.ai_kind ?? null,
        peer_ai_instance_id: opened.peer_ai_instance_id ?? person.ai_instance_id,
        stay_open: opened.stay_open ?? person.stay_open ?? null,
      });
      setTab("messages");
      await refreshMessages(opened.conversation_id);
      await loadInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法打开会话");
    }
  }

  async function openSession(item: InboxSession) {
    setError(null);
    try {
      // AI 会话走 direct，保证带上任务列表并落到正确会话
      if (item.kind === "ai" || item.peer_ai_instance_id) {
        const person = inbox?.people.find(
          (row) =>
            (item.peer_ai_instance_id && row.ai_instance_id === item.peer_ai_instance_id) ||
            (item.peer_account_id && row.account_id === item.peer_account_id),
        );
        if (person) {
          await openPerson(person);
          return;
        }
      }
      if (item.conversation_id) {
        await openConversation(item.conversation_id);
        return;
      }
      const person = inbox?.people.find(
        (row) =>
          (item.peer_ai_instance_id && row.ai_instance_id === item.peer_ai_instance_id) ||
          (item.peer_account_id && row.account_id === item.peer_account_id),
      );
      if (person) await openPerson(person);
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法打开会话");
    }
  }

  async function send(body: string, action = "text") {
    if (!chat || !body.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api("/v1/chat/messages", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          conversation_id: chat.conversation_id,
          client_message_id: crypto.randomUUID(),
          body: body.trim(),
          action,
        },
      });
      setDraft("");
      await refreshMessages(chat.conversation_id);
      await loadInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  }

  async function act(task: TaskItem, action: string) {
    await api(`/v1/tasks/${task.id}/actions`, {
      method: "POST",
      token: props.session.accessToken,
      body: { action, expected_version: task.version },
    });
    await loadTasks();
    if (chat) {
      const context = await api<OpenChat>(`/v1/chat/conversations/${chat.conversation_id}/context`, {
        token: props.session.accessToken,
      });
      setChat(context);
    }
  }

  const keyword = query.trim().toLowerCase();
  const regionSessions = useMemo(() => {
    const rows = inbox?.sessions ?? [];
    const peopleRows = inbox?.people ?? [];
    return rows.filter((item) => sessionInRegion(item, region, peopleRows));
  }, [inbox, region]);
  const sessions = useMemo(() => {
    const scoped =
      props.session.role === "hotel_owner" && ownerHideAi
        ? regionSessions.filter((item) => item.kind !== "ai" && item.role !== "ai")
        : regionSessions;
    const filtered = keyword
      ? scoped.filter((item) =>
          [item.title, item.subtitle, item.last_message, item.branch_name ?? ""]
            .join(" ")
            .toLowerCase()
            .includes(keyword),
        )
      : scoped;
    const withPin = filtered.map((item) => ({
      ...item,
      pinned: pinnedKeys.includes(item.session_key) || item.pinned,
      user_pinned: pinnedKeys.includes(item.session_key),
    }));
    withPin.sort((a, b) => {
      const ap = pinnedKeys.includes(a.session_key) ? 1 : 0;
      const bp = pinnedKeys.includes(b.session_key) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.last_message_at.localeCompare(a.last_message_at);
    });
    return withPin;
  }, [regionSessions, keyword, pinnedKeys, ownerHideAi, props.session.role]);

  const people = useMemo(() => {
    const rows = (inbox?.people ?? []).filter((item) => region === "all" || item.branch_id === region);
    if (!keyword) return rows;
    return rows.filter((item) =>
      [item.display_name, ROLE_LABEL[item.role] ?? item.role, item.branch_name ?? ""].join(" ").toLowerCase().includes(keyword),
    );
  }, [inbox, keyword, region]);

  const regionLabel = region === "all"
    ? "全局"
    : (inbox?.branches.find((branch) => branch.branch_id === region)?.display_name ?? "全局");

  function chooseRegion(next: string) {
    setRegion(next);
    setTaskPage(1);
    setTaskPageInput("1");
    setRegionOpen(false);
    setChat(null);
    window.localStorage.setItem(`hotel_region_${props.session.accountId}`, next);
    loadTasks(next).catch(() => undefined);
  }

  useEffect(() => {
    if (!inbox || region === "all") return;
    if (!inbox.branches.some((branch) => branch.branch_id === region)) {
      setRegion("all");
      window.localStorage.setItem(`hotel_region_${props.session.accountId}`, "all");
    }
  }, [inbox, region, props.session.accountId]);

  const groupedPeople = useMemo(() => {
    if (contactMode === "all") return [{ title: "全员", items: people }];
    const groups = new Map<string, Person[]>();
    for (const person of people) {
      const key = person.branch_name ?? "酒店";
      const list = groups.get(key) ?? [];
      list.push(person);
      groups.set(key, list);
    }
    return [...groups.entries()].map(([title, items]) => ({ title, items }));
  }, [people, contactMode]);

  const boardSource =
    taskFilter === "completed_library"
      ? completedTasks
      : taskFilter === "recycle"
        ? recycleTasks
        : tasks;
  const visibleTasks = boardSource.filter((task) => {
    if (region !== "all" && task.branch_id && task.branch_id !== region) return false;
    if (taskFilter === "completed_library" || taskFilter === "recycle") return true;
    return taskFilter === "all" || task.status === taskFilter;
  });
  const taskPageCount = Math.max(1, Math.ceil(visibleTasks.length / TASK_PAGE_SIZE));
  const safeTaskPage = Math.min(Math.max(1, taskPage), taskPageCount);
  const pagedTasks = visibleTasks.slice(
    (safeTaskPage - 1) * TASK_PAGE_SIZE,
    safeTaskPage * TASK_PAGE_SIZE,
  );
  const openTaskCount = tasks.filter((task) => {
    if (region !== "all" && task.branch_id && task.branch_id !== region) return false;
    return OPEN_TASK_STATUS.has(task.status);
  }).length;
  const archiveReadOnly = taskFilter === "completed_library" || taskFilter === "recycle";
  const unreadTotal = regionSessions.reduce((sum, item) => sum + item.unread_count, 0);
  const regionMenu = regionOpen ? (
    <div className="wx-region-menu" role="menu">
      <button type="button" className={region === "all" ? "active" : ""} onClick={() => chooseRegion("all")}>
        全局
      </button>
      {(inbox?.branches ?? []).map((branch) => (
        <button
          key={branch.branch_id}
          type="button"
          className={region === branch.branch_id ? "active" : ""}
          onClick={() => chooseRegion(branch.branch_id)}
        >
          {branch.display_name}
        </button>
      ))}
    </div>
  ) : null;

  return (
    <div className={`wx-shell tab-${tab} ${chat && tab === "messages" ? "chat-open" : ""}`} data-channel="web">
      <aside className="wx-rail">
        <div className="wx-region">
          <button
            type="button"
            className="wx-me"
            title={`${props.session.displayName} · ${regionLabel}`}
            aria-label="切换区域"
            aria-expanded={regionOpen}
            onClick={() => setRegionOpen((open) => !open)}
          >
            {avatarText(props.session.displayName)}
          </button>
          <span className="wx-region-label">{regionLabel}</span>
          {regionMenu}
        </div>
        <div className="wx-channel">网页版</div>
        <button type="button" className={tab === "messages" ? "active" : ""} onClick={() => setTab("messages")}>
          消息
          {unreadTotal > 0 ? <span className="wx-badge">{unreadTotal > 99 ? "99+" : unreadTotal}</span> : null}
        </button>
        <button type="button" className={tab === "contacts" ? "active" : ""} onClick={() => setTab("contacts")}>
          通讯录
        </button>
        <button type="button" className={tab === "tasks" ? "active" : ""} onClick={() => setTab("tasks")}>
          任务
          {openTaskCount > 0 ? <span className="wx-badge">{openTaskCount > 99 ? "99+" : openTaskCount}</span> : null}
        </button>
        <button
          type="button"
          className={tab === "settings" ? "active" : ""}
          onClick={() => {
            setTab("settings");
            setSettingsView("menu");
          }}
        >
          设置
        </button>
      </aside>

      <section className="wx-list">
        <header className="wx-list-head">
          <div>
            <strong>{tab === "messages" ? "消息" : tab === "contacts" ? "通讯录" : tab === "tasks" ? "任务看板" : "设置"}</strong>
            <div className="muted">{ROLE_LABEL[props.session.role] ?? props.session.role} · {regionLabel}</div>
            <div className="wx-region wx-region-mobile">
              <button type="button" className="wx-region-switch" aria-label="切换区域" onClick={() => setRegionOpen((open) => !open)}>
                切换区域
              </button>
              {regionMenu}
            </div>
          </div>
        </header>
        {tab === "messages" || tab === "contacts" ? (
          <input
            className="wx-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tab === "messages" ? "搜索会话、群和人员" : "搜索人员"}
          />
        ) : null}
        {tab === "messages" && props.session.role === "hotel_owner" ? (
          <div className="wx-modes">
            <button type="button" className={!ownerHideAi ? "active" : ""} onClick={() => setOwnerHideAi(false)}>
              全部消息
            </button>
            <button type="button" className={ownerHideAi ? "active" : ""} onClick={() => setOwnerHideAi(true)}>
              隐藏 AI 消息
            </button>
          </div>
        ) : null}
        {error ? <p className="error wx-error">{error}</p> : null}

        {tab === "messages" ? (
          <ul className="wx-rows">
            {sessions.map((item) => (
              <li key={item.session_key}>
                <button type="button" className={item.pinned ? "pinned" : ""} onClick={() => void openSession(item)}>
                  <span
                    className={`wx-avatar ${roleClass(item.role)}${isStayClosedAi(item) ? " closed" : ""}`}
                    title={isStayClosedAi(item) ? "未开放住次" : undefined}
                  >
                    {item.kind === "group" ? "群" : avatarText(item.title)}
                  </span>
                  <span className="wx-row-main">
                    <span className="wx-row-top">
                      <strong>{item.title}</strong>
                      <time>{formatTime(item.last_message_at)}</time>
                    </span>
                    <span className={`wx-row-sub ${isAiSession(item) ? "ai-preview" : ""}`}>
                      {item.pinned ? "置顶 · " : ""}
                      {previewSessionMessage(item)}
                    </span>
                  </span>
                  {item.unread_count > 0 ? <span className="wx-badge">{item.unread_count}</span> : null}
                </button>
                <button
                  type="button"
                  className={`wx-pin ${pinnedKeys.includes(item.session_key) ? "active" : ""}`}
                  title={pinnedKeys.includes(item.session_key) ? "取消置顶" : "置顶"}
                  aria-label={pinnedKeys.includes(item.session_key) ? "取消置顶" : "置顶"}
                  onClick={(event) => {
                    event.stopPropagation();
                    togglePin(item.session_key);
                  }}
                >
                  {pinnedKeys.includes(item.session_key) ? "取消置顶" : "置顶"}
                </button>
              </li>
            ))}
            {sessions.length === 0 ? <li className="muted wx-empty">还没有会话。到通讯录点开头像即可聊天。</li> : null}
          </ul>
        ) : null}

        {tab === "contacts" ? (
          <div>
            <div className="wx-modes">
              <button type="button" className={contactMode === "all" ? "active" : ""} onClick={() => setContactMode("all")}>
                全员
              </button>
              <button type="button" className={contactMode === "branch" ? "active" : ""} onClick={() => setContactMode("branch")}>
                分店模式
              </button>
            </div>
            <p className="muted wx-empty">群聊只包含人员账号，用于人员沟通。AI 账号以联系人形式出现。</p>
            {regionSessions
              .filter((item) => item.kind === "group")
              .filter((item) => !keyword || item.title.toLowerCase().includes(keyword))
              .map((item) => (
                <button key={item.session_key} type="button" className="wx-contact" onClick={() => void openSession(item)}>
                  <span className="wx-avatar group">群</span>
                  <span>
                    <strong>{item.title}</strong>
                    <em>人员群</em>
                  </span>
                </button>
              ))}
            {groupedPeople.map((group) => (
              <div key={group.title}>
                <div className="wx-group-title">{group.title}</div>
                {group.items.map((person) => (
                  <button
                    key={person.person_id}
                    type="button"
                    className={`wx-contact${isStayClosedAi(person) ? " closed" : ""}`}
                    onClick={() => void openPerson(person)}
                  >
                    <span
                      className={`wx-avatar ${roleClass(person.role)}${isStayClosedAi(person) ? " closed" : ""}`}
                      title={isStayClosedAi(person) ? "未开放住次" : undefined}
                    >
                      {avatarText(person.display_name)}
                    </span>
                    <span>
                      <strong>{person.display_name}</strong>
                      <em>
                        {person.kind === "ai"
                          ? `${aiRoleLabel(person.ai_kind)}${person.stay_open === false ? " · 未开放" : ""}`
                          : (ROLE_LABEL[person.role] ?? person.role)}
                        {person.branch_name ? ` · ${person.branch_name}` : ""}
                      </em>
                    </span>
                    {(person.unread_count ?? 0) > 0 ? (
                      <span className="wx-badge">{(person.unread_count ?? 0) > 99 ? "99+" : person.unread_count}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : null}

        {tab === "tasks" ? <p className="muted wx-empty">按状态查看当前可见任务。</p> : null}
      </section>

      <section className="wx-main">
        {tab === "messages" && chat ? (
          <div className="wx-chat">
            <header className="wx-chat-head">
              <button
                type="button"
                className="wx-back"
                onClick={() => {
                  setCheckoutArmed(false);
                  setChat(null);
                }}
              >
                返回
              </button>
              <div>
                <strong>{chat.title}</strong>
                <div className="muted">
                  {chat.kind === "group"
                    ? "人员群"
                    : chat.kind === "ai"
                      ? aiRoleLabel(chat.ai_kind)
                      : (ROLE_LABEL[chat.role] ?? chat.role)}
                  {chat.can_send ? "" : " · 只读"}
                </div>
              </div>
            </header>
            {canManageStay &&
            chat.kind === "ai" &&
            (chat.ai_kind ?? "room") === "room" &&
            chat.peer_ai_instance_id ? (
              <div className="wx-stay-commands">
                <div className="wx-stay-status">
                  <span className="muted">客房指令</span>
                  <strong className={chat.stay_open ? "open" : "closed"}>
                    {busy
                      ? "处理中…"
                      : chat.stay_open
                        ? "当前：已开放"
                        : "当前：未开放（灰显）"}
                  </strong>
                </div>
                <div className="wx-stay-actions">
                  <button
                    type="button"
                    className={chat.stay_open ? undefined : "primary"}
                    disabled={busy}
                    onClick={() => {
                      setCheckoutArmed(false);
                      void openStayForAi(chat.peer_ai_instance_id!, chat.title);
                    }}
                  >
                    {busy ? "处理中…" : "下达开放"}
                  </button>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => void checkoutStayForAi(chat.peer_ai_instance_id!, chat.title)}
                  >
                    {busy ? "退房中…" : checkoutArmed ? "再点一次确认退房" : "下达退房"}
                  </button>
                  {checkoutArmed ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setCheckoutArmed(false)}
                    >
                      取消
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {chat.tasks?.length ? (
              <div className="wx-related">
                <strong>相关任务</strong>
                {chat.tasks.map((task) => (
                  <div key={task.id} className="wx-task-card">
                    <span>
                      {SERVICE_LABEL[task.service_code] ?? task.service_code} · {STATUS_LABEL[task.status] ?? task.status}
                      {task.summary ? ` · ${task.summary}` : ""}
                    </span>
                    {chat.kind !== "ai" || props.session.role !== "staff" ? (
                      <button type="button" onClick={() => void send(`任务：${SERVICE_LABEL[task.service_code] ?? task.service_code}，状态 ${STATUS_LABEL[task.status] ?? task.status}`, "task_card")}>
                        发到会话
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            <div className="wx-messages">
              {messages.map((message) => {
                const mine = message.sender_account_id === props.session.accountId;
                return (
                  <div key={message.message_id} className={`wx-bubble-row ${mine ? "mine" : ""}`}>
                    <span className={`wx-avatar ${mine ? "owner" : "person"}`}>
                      {avatarText(mine ? props.session.displayName : (message.sender_display_name ?? "聊"))}
                    </span>
                    <div className={`wx-bubble ${message.action === "task_card" ? "task" : ""}`}>
                      {!mine ? <em>{message.sender_display_name ?? ""}</em> : null}
                      <span>{message.body}</span>
                    </div>
                  </div>
                );
              })}
              {messages.length === 0 ? <p className="muted">还没有消息。可以在这里沟通任务。</p> : null}
            </div>
            {chat.can_send ? (
              <form
                className="wx-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send(draft);
                }}
              >
                <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} placeholder="输入消息，沟通工作或任务" />
                <button type="submit" className="primary" disabled={busy || !draft.trim()}>
                  发送
                </button>
              </form>
            ) : (
              <p className="muted wx-readonly">服务员可以查看 AI 消息和相关任务，但不能向 AI 发送消息。</p>
            )}
          </div>
        ) : null}

        {tab === "messages" && !chat ? (
          <div className="wx-placeholder">
            <h2>消息</h2>
            <p>点开左侧会话或通讯录里的头像，即可聊天并沟通任务。</p>
            <p className="muted">AI 会话预览聊天内容；任务请到任务模块查看。老板可选择隐藏 AI 消息。</p>
          </div>
        ) : null}

        {tab === "contacts" ? (
          <div className="wx-placeholder">
            <h2>通讯录</h2>
            <p>每个账号都像一位联系人。点开头像进入聊天。</p>
            <p className="muted">
              老板 / 经理 / 前台进入客房 AI 会话后，可下达开放与退房指令。
            </p>
          </div>
        ) : null}

        {tab === "tasks" ? (
          <div className="wx-board">
            <h2>任务看板</h2>
            <div className="wx-task-filters">
              {[
                ["all", "进行中"],
                ["pending_accept", "待接单"],
                ["in_service", "服务中"],
                ["manual_handle", "人工处理"],
                ["completed_library", "已完成库"],
                ["recycle", "回收站"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={taskFilter === value ? "active" : ""}
                  onClick={() => {
                    const next = value ?? "all";
                    setTaskFilter(next);
                    setTaskPage(1);
                    setTaskPageInput("1");
                    if (next === "completed_library") void loadCompletedLibrary().catch(() => undefined);
                    if (next === "recycle") void loadRecycleBin().catch(() => undefined);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {taskFilter === "recycle" ? (
              <p className="muted">退房后未完成任务与对客聊天在此只读留存，满一个月自动清除。</p>
            ) : null}
            {taskFilter === "completed_library" ? (
              <p className="muted">
                已完成任务进入历史库便于统计。
                {props.session.role === "staff" ? "员工仅可见近一个月。" : null}
                {canPurgeCompleted ? "老板可清除。" : null}
              </p>
            ) : null}
            {taskFilter === "recycle" && recycleChats.length > 0 ? (
              <div className="wx-task-list" style={{ marginBottom: 12 }}>
                {recycleChats.map((chatRow) => (
                  <article key={chatRow.id} className="wx-task-row">
                    <div className="wx-task-main">
                      <div className="wx-task-title">
                        <strong>回收聊天</strong>
                        {chatRow.room_id ? <span className="wx-task-room">房 {chatRow.room_id}</span> : null}
                      </div>
                      <div className="wx-task-meta">
                        {chatRow.recycled_at ? <span>{formatDateTime(chatRow.recycled_at)}</span> : null}
                        {chatRow.branch_name ? <span>{chatRow.branch_name}</span> : null}
                      </div>
                      <p className="wx-task-summary">
                        {chatRow.preview.map((item) => item.body).join(" / ") || "（无预览）"}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
            <div className="wx-task-list">
              {pagedTasks.map((task) => (
                <article key={task.id} className="wx-task-row">
                  <TaskIdentity sourceAiName={task.source_ai_name} roomNumber={task.room_number} />
                  <div className="wx-task-main">
                    <div className="wx-task-title">
                      <strong>{SERVICE_LABEL[task.service_code] ?? task.service_code}</strong>
                      <span className="wx-task-status">{STATUS_LABEL[task.status] ?? task.status}</span>
                    </div>
                    <div className="wx-task-meta">
                      {task.created_at ? <span>{formatDateTime(task.created_at)}</span> : null}
                      {task.branch_name ? <span>{task.branch_name}</span> : null}
                      <span>{task.priority}</span>
                    </div>
                    {task.summary ? <p className="wx-task-summary">{task.summary}</p> : null}
                  </div>
                  {!archiveReadOnly &&
                  (props.session.role === "staff" ||
                    props.session.role === "branch_admin" ||
                    props.session.role === "hotel_owner" ||
                    props.session.role === "front_desk") ? (
                    <div className="wx-task-actions">
                      <button type="button" onClick={() => void act(task, "accept")}>
                        接单
                      </button>
                      <button type="button" onClick={() => void act(task, "complete")}>
                        完成
                      </button>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
            {visibleTasks.length === 0 ? <p className="muted">当前没有可见任务。</p> : null}
            {visibleTasks.length > 0 ? (
              <div className="wx-task-pager">
                <button
                  type="button"
                  disabled={safeTaskPage <= 1}
                  onClick={() => {
                    const next = safeTaskPage - 1;
                    setTaskPage(next);
                    setTaskPageInput(String(next));
                  }}
                >
                  上一页
                </button>
                <span>
                  第 {safeTaskPage} / {taskPageCount} 页 · 共 {visibleTasks.length} 条
                </span>
                <button
                  type="button"
                  disabled={safeTaskPage >= taskPageCount}
                  onClick={() => {
                    const next = safeTaskPage + 1;
                    setTaskPage(next);
                    setTaskPageInput(String(next));
                  }}
                >
                  下一页
                </button>
                <label className="wx-task-goto">
                  跳至
                  <input
                    type="number"
                    min={1}
                    max={taskPageCount}
                    value={taskPageInput}
                    onChange={(event) => setTaskPageInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      const parsed = Number.parseInt(taskPageInput, 10);
                      if (!Number.isFinite(parsed)) return;
                      const next = Math.min(Math.max(1, parsed), taskPageCount);
                      setTaskPage(next);
                      setTaskPageInput(String(next));
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const parsed = Number.parseInt(taskPageInput, 10);
                      if (!Number.isFinite(parsed)) return;
                      const next = Math.min(Math.max(1, parsed), taskPageCount);
                      setTaskPage(next);
                      setTaskPageInput(String(next));
                    }}
                  >
                    确定
                  </button>
                </label>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === "settings" ? (
          <div className="wx-settings">
            {settingsView === "menu" ? (
              <>
                <h2>设置</h2>
                <p className="muted">
                  {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
                </p>
                <div className="settings-menu">
                  <button type="button" className="settings-item" onClick={() => setSettingsView("personal")}>
                    <span>
                      <strong>个人设置</strong>
                      <br />
                      <span className="muted">修改自己的登录密码</span>
                    </span>
                    <span className="muted">›</span>
                  </button>
                  <button type="button" className="settings-item" onClick={() => setSettingsView("home")}>
                    <span>工作台概览</span>
                    <span className="muted">›</span>
                  </button>
                  {props.session.role === "hotel_owner" || props.session.role === "branch_admin" ? (
                    <button type="button" className="settings-item" onClick={() => setSettingsView("org")}>
                      <span>
                        <strong>组织与账号</strong>
                        <br />
                        <span className="muted">
                          {props.session.role === "hotel_owner" && region !== "all"
                            ? "本分店账号 · 生成服务员/前台/AI"
                            : props.session.role === "hotel_owner"
                              ? "全局账号 · 生成酒店经理"
                              : "账号列表 · 生成下级"}
                        </span>
                      </span>
                      <span className="muted">›</span>
                    </button>
                  ) : null}
                  {props.session.role === "hotel_owner" || props.session.role === "branch_admin" ? (
                    <button type="button" className="settings-item" onClick={() => setSettingsView("rooms")}>
                      <span>房间与设备</span>
                      <span className="muted">›</span>
                    </button>
                  ) : null}
                  {props.session.role === "hotel_owner" ? (
                    <button type="button" className="settings-item" onClick={() => setSettingsView("finance")}>
                      <span>积分与余额</span>
                      <span className="muted">›</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="settings-item"
                    onClick={() => {
                      setSettingsView("recycle");
                      void loadRecycleBin().catch(() => undefined);
                    }}
                  >
                    <span>
                      <strong>回收站</strong>
                      <br />
                      <span className="muted">退房归档 · 只读 · 满月清除</span>
                    </span>
                    <span className="muted">›</span>
                  </button>
                  <button
                    type="button"
                    className="settings-item"
                    onClick={() => {
                      setSettingsView("completed");
                      void loadCompletedLibrary().catch(() => undefined);
                    }}
                  >
                    <span>
                      <strong>已完成内容库</strong>
                      <br />
                      <span className="muted">
                        {props.session.role === "staff"
                          ? "本分店近一个月"
                          : props.session.role === "branch_admin"
                            ? "本分店全部"
                            : "全店统计 · 可清除"}
                      </span>
                    </span>
                    <span className="muted">›</span>
                  </button>
                </div>
                {props.session.role === "staff" ? (
                  <p className="muted">服务员可在消息里与可见人员沟通，并在任务看板处理任务。</p>
                ) : null}
                <button type="button" className="primary" onClick={props.onLogout}>
                  退出登录
                </button>
              </>
            ) : null}
            {settingsView === "personal" ? (
              <PersonalSettingsPanel session={props.session} onBack={() => setSettingsView("menu")} />
            ) : null}
            {settingsView === "home" ? (
              <>
                <button type="button" className="linkish" onClick={() => setSettingsView("menu")}>
                  ← 返回设置
                </button>
                <HomePage session={props.session} />
              </>
            ) : null}
            {settingsView === "org" ? (
              <>
                <button type="button" className="linkish" onClick={() => setSettingsView("menu")}>
                  ← 返回设置
                </button>
                <OrgPage session={props.session} activeRegion={region} />
              </>
            ) : null}
            {settingsView === "rooms" ? (
              <>
                <button type="button" className="linkish" onClick={() => setSettingsView("menu")}>
                  ← 返回设置
                </button>
                <RoomsPage session={props.session} />
              </>
            ) : null}
            {settingsView === "finance" ? (
              <>
                <button type="button" className="linkish" onClick={() => setSettingsView("menu")}>
                  ← 返回设置
                </button>
                <FinancePage session={props.session} />
              </>
            ) : null}
            {settingsView === "recycle" ? (
              <>
                <button type="button" className="linkish" onClick={() => setSettingsView("menu")}>
                  ← 返回设置
                </button>
                <h2>回收站</h2>
                <p className="muted">只读查看退房后的聊天与未完成任务，满一个月自动清除。</p>
                {recycleChats.length === 0 && recycleTasks.length === 0 ? (
                  <p className="muted">回收站为空。</p>
                ) : null}
                {recycleChats.map((chatRow) => (
                  <article key={chatRow.id} className="wx-task-row">
                    <div className="wx-task-main">
                      <strong>回收聊天</strong>
                      <p className="wx-task-summary">
                        {chatRow.preview.map((item) => item.body).join(" / ") || "（无预览）"}
                      </p>
                    </div>
                  </article>
                ))}
                {recycleTasks.map((task) => (
                  <article key={task.id} className="wx-task-row">
                    <TaskIdentity sourceAiName={task.source_ai_name} roomNumber={task.room_number} />
                    <div className="wx-task-main">
                      <div className="wx-task-title">
                        <strong>{SERVICE_LABEL[task.service_code] ?? task.service_code}</strong>
                        <span className="wx-task-status">{STATUS_LABEL[task.status] ?? task.status}</span>
                      </div>
                      <div className="wx-task-meta">
                        {task.created_at ? <span>{formatDateTime(task.created_at)}</span> : null}
                        {task.branch_name ? <span>{task.branch_name}</span> : null}
                      </div>
                      {task.summary ? <p className="wx-task-summary">{task.summary}</p> : null}
                    </div>
                  </article>
                ))}
              </>
            ) : null}
            {settingsView === "completed" ? (
              <>
                <button type="button" className="linkish" onClick={() => setSettingsView("menu")}>
                  ← 返回设置
                </button>
                <h2>已完成内容库</h2>
                <p className="muted">
                  {props.session.role === "staff"
                    ? "仅本分店近一个月。"
                    : props.session.role === "branch_admin"
                      ? "本分店全部已完成任务。"
                      : "全店已完成任务，可清除。"}
                </p>
                {canPurgeCompleted ? (
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || completedTasks.length === 0}
                    onClick={() => {
                      void (async () => {
                        if (!window.confirm("确认清除当前可见范围内的已完成内容库？此操作不可恢复。")) {
                          return;
                        }
                        setBusy(true);
                        try {
                          await api("/v1/archive/completed", {
                            method: "DELETE",
                            token: props.session.accessToken,
                            body: {
                              hotel_id: props.session.hotelId,
                              branch_id: branchQuery(),
                            },
                          });
                          await loadCompletedLibrary();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "清除失败");
                        } finally {
                          setBusy(false);
                        }
                      })();
                    }}
                  >
                    清除已完成库
                  </button>
                ) : null}
                {completedTasks.length === 0 ? <p className="muted">暂无已完成记录。</p> : null}
                {completedTasks.map((task) => (
                  <article key={task.id} className="wx-task-row">
                    <TaskIdentity sourceAiName={task.source_ai_name} roomNumber={task.room_number} />
                    <div className="wx-task-main">
                      <div className="wx-task-title">
                        <strong>{SERVICE_LABEL[task.service_code] ?? task.service_code}</strong>
                        <span className="wx-task-status">{STATUS_LABEL[task.status] ?? task.status}</span>
                      </div>
                      <div className="wx-task-meta">
                        {task.created_at ? <span>{formatDateTime(task.created_at)}</span> : null}
                        {task.branch_name ? <span>{task.branch_name}</span> : null}
                      </div>
                      {task.summary ? <p className="wx-task-summary">{task.summary}</p> : null}
                    </div>
                  </article>
                ))}
              </>
            ) : null}
          </div>
        ) : null}
      </section>

      <nav className="wx-tabs">
        <button type="button" className={tab === "messages" ? "active" : ""} onClick={() => { setTab("messages"); setChat(null); }}>
          消息
          {unreadTotal > 0 ? <span className="wx-badge">{unreadTotal > 99 ? "99+" : unreadTotal}</span> : null}
        </button>
        <button type="button" className={tab === "contacts" ? "active" : ""} onClick={() => { setTab("contacts"); setChat(null); }}>
          通讯录
        </button>
        <button type="button" className={tab === "tasks" ? "active" : ""} onClick={() => { setTab("tasks"); setChat(null); }}>
          任务
          {openTaskCount > 0 ? <span className="wx-badge">{openTaskCount > 99 ? "99+" : openTaskCount}</span> : null}
        </button>
        <button
          type="button"
          className={tab === "settings" ? "active" : ""}
          onClick={() => {
            setTab("settings");
            setSettingsView("menu");
            setChat(null);
          }}
        >
          设置
        </button>
      </nav>
    </div>
  );
}
