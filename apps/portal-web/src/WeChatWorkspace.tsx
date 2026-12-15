import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import {
  FinancePage,
  HomePage,
  OrgPage,
  PersonalSettingsPanel,
  RoomsPage,
} from "./App";
import { ROLE_LABEL } from "./roles";
import type { Session } from "./session";

type Person = {
  person_id: string;
  kind: "account" | "ai";
  account_id: string | null;
  ai_instance_id: string | null;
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
};

type OpenChat = {
  conversation_id: string;
  title: string;
  role: string;
  kind: string;
  can_send: boolean;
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
  return role === "hotel_owner" || role === "branch_admin" || role === "staff";
}

function avatarText(name: string): string {
  return name.trim().slice(0, 1) || "聊";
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
  const [taskFilter, setTaskFilter] = useState("all");
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageInput, setTaskPageInput] = useState("1");
  const [ownerHideAi, setOwnerHideAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const TASK_PAGE_SIZE = 10;
  const [settingsView, setSettingsView] = useState<
    "menu" | "personal" | "org" | "rooms" | "finance" | "home"
  >("menu");

  async function loadInbox() {
    const data = await api<Inbox>("/v1/chat/inbox", { token: props.session.accessToken });
    setInbox(data);
  }

  async function loadTasks(activeRegion = region) {
    const branchId =
      activeRegion !== "all"
        ? activeRegion
        : props.session.role === "hotel_owner"
          ? undefined
          : props.session.branchId;
    const data = await api<{ items: TaskItem[] }>("/v1/tasks", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: branchId,
      },
    });
    setTasks(data.items ?? []);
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
      setChat(opened);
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

  const visibleTasks = tasks.filter((task) => {
    if (region !== "all" && task.branch_id && task.branch_id !== region) return false;
    return taskFilter === "all" || task.status === taskFilter;
  });
  const taskPageCount = Math.max(1, Math.ceil(visibleTasks.length / TASK_PAGE_SIZE));
  const safeTaskPage = Math.min(Math.max(1, taskPage), taskPageCount);
  const pagedTasks = visibleTasks.slice(
    (safeTaskPage - 1) * TASK_PAGE_SIZE,
    safeTaskPage * TASK_PAGE_SIZE,
  );
  const openTaskCount = visibleTasks.filter((task) => OPEN_TASK_STATUS.has(task.status)).length;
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
                  <span className={`wx-avatar ${roleClass(item.role)}`}>{item.kind === "group" ? "群" : avatarText(item.title)}</span>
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
                  <button key={person.person_id} type="button" className="wx-contact" onClick={() => void openPerson(person)}>
                    <span className={`wx-avatar ${roleClass(person.role)}`}>{avatarText(person.display_name)}</span>
                    <span>
                      <strong>{person.display_name}</strong>
                      <em>
                        {ROLE_LABEL[person.role] ?? person.role}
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
              <button type="button" className="wx-back" onClick={() => setChat(null)}>
                返回
              </button>
              <div>
                <strong>{chat.title}</strong>
                <div className="muted">
                  {chat.kind === "group" ? "人员群" : (ROLE_LABEL[chat.role] ?? chat.role)}
                  {chat.can_send ? "" : " · 只读"}
                </div>
              </div>
            </header>
            {chat.tasks?.length ? (
              <div className="wx-related">
                <strong>相关任务</strong>
                {chat.tasks.map((task) => (
                  <div key={task.id} className="wx-task-card">
                    <span>
                      {SERVICE_LABEL[task.service_code] ?? task.service_code} · {STATUS_LABEL[task.status] ?? task.status}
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
            <p>每个账号都像一位联系人。点开头像即可聊天。</p>
            <p className="muted">全员可以看到当前身份可见的全部联系人，分店模式按分店酒店分组。</p>
          </div>
        ) : null}

        {tab === "tasks" ? (
          <div className="wx-board">
            <h2>任务看板</h2>
            <div className="wx-task-filters">
              {[
                ["all", "全部"],
                ["pending_accept", "待接单"],
                ["in_service", "服务中"],
                ["manual_handle", "人工处理"],
                ["completed", "已完成"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={taskFilter === value ? "active" : ""}
                  onClick={() => {
                    setTaskFilter(value ?? "all");
                    setTaskPage(1);
                    setTaskPageInput("1");
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="wx-task-list">
              {pagedTasks.map((task) => (
                <article key={task.id} className="wx-task-row">
                  <div className="wx-task-main">
                    <div className="wx-task-title">
                      <strong>{SERVICE_LABEL[task.service_code] ?? task.service_code}</strong>
                      <span className="wx-task-status">{STATUS_LABEL[task.status] ?? task.status}</span>
                      {task.room_number ? <span className="wx-task-room">房 {task.room_number}</span> : null}
                    </div>
                    <div className="wx-task-meta">
                      {task.created_at ? <span>{formatDateTime(task.created_at)}</span> : null}
                      {task.branch_name ? <span>{task.branch_name}</span> : null}
                      {task.source_ai_name ? <span>{task.source_ai_name}</span> : null}
                      <span>{task.priority}</span>
                    </div>
                    {task.summary ? <p className="wx-task-summary">{task.summary}</p> : null}
                  </div>
                  {props.session.role === "staff" || props.session.role === "branch_admin" || props.session.role === "hotel_owner" ? (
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
                        <span className="muted">账号列表 · 生成下级</span>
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
                <OrgPage session={props.session} />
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
