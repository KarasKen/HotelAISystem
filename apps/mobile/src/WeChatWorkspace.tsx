import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api } from "./api";
import { AI_KIND_LABEL, ROLE_LABEL } from "./roles";

export type MobileSession = {
  accessToken: string;
  role: string;
  displayName: string;
  accountId?: string;
  hotelId: string | null;
  branchId: string | null;
};

type Person = {
  person_id: string;
  account_id: string | null;
  ai_instance_id: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  display_name: string;
  role: string;
  branch_id: string | null;
  branch_name: string | null;
};

type InboxSession = {
  session_key: string;
  kind: string;
  conversation_id: string | null;
  title: string;
  role: string;
  unread_count: number;
  pinned: boolean;
  last_message: string;
  peer_account_id: string | null;
  peer_ai_instance_id: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  branch_id: string | null;
  branch_name: string | null;
};

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  version: number;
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
};

type ChatMessage = {
  message_id: string;
  sender_account_id: string | null;
  sender_display_name?: string;
  body: string;
};

function isAiSession(item: { kind: string; role: string }): boolean {
  return item.kind === "ai" || item.role === "ai";
}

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

/** 会话列表预览：AI 通知只留摘要 */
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

const SERVICE_LABEL: Record<string, string> = {
  delivery: "客房送物",
  cleaning: "客房清扫",
  dining: "餐饮",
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

const OPEN_TASK_STATUS = new Set([
  "pending_confirm",
  "pending_accept",
  "in_service",
  "manual_handle",
  "pending_review",
]);

function loadPinnedKeys(accountId?: string): string[] {
  if (!accountId) return [];
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(`hotel_pin_${accountId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function sessionInRegion(item: InboxSession, region: string, people: Person[]): boolean {
  if (region === "all") return true;
  if (item.kind === "group") {
    if (item.title === "全员群" || item.title === "经理群") return false;
    return item.branch_id === region;
  }
  const peer = people.find(
    (person) =>
      (item.peer_account_id && person.account_id === item.peer_account_id) ||
      (item.peer_ai_instance_id && person.ai_instance_id === item.peer_ai_instance_id),
  );
  if (peer) return peer.branch_id === region;
  return item.branch_id === region;
}

function newId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `m_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function usesWeChatShell(role: string) {
  return (
    role === "hotel_owner" ||
    role === "branch_admin" ||
    role === "staff" ||
    role === "front_desk"
  );
}

export function MobileWeChat(props: {
  session: MobileSession;
  onLogout: () => void;
  settings: ReactNode | ((ctx: { region: string }) => ReactNode);
  initialTab?: "messages" | "contacts" | "tasks" | "settings";
}) {
  const [tab, setTab] = useState<"messages" | "contacts" | "tasks" | "settings">(props.initialTab ?? "messages");
  const [query, setQuery] = useState("");
  const [contactMode, setContactMode] = useState<"all" | "branch">("all");
  const [region, setRegion] = useState("all");
  const [regionOpen, setRegionOpen] = useState(false);
  const [branches, setBranches] = useState<Array<{ branch_id: string; display_name: string }>>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [sessions, setSessions] = useState<InboxSession[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [chat, setChat] = useState<OpenChat | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => loadPinnedKeys(props.session.accountId));
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageInput, setTaskPageInput] = useState("1");
  const [ownerHideAi, setOwnerHideAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const TASK_PAGE_SIZE = 10;
  const canManageStay =
    props.session.role === "hotel_owner" ||
    props.session.role === "branch_admin" ||
    props.session.role === "front_desk";

  async function loadInbox(opts?: { lockStay?: { aiInstanceId: string; stay_open: boolean } }) {
    const data = await api<{
      people: Person[];
      sessions: InboxSession[];
      branches: Array<{ branch_id: string; display_name: string }>;
    }>("/v1/chat/inbox", {
      token: props.session.accessToken,
    });
    setPeople(data.people ?? []);
    setSessions(data.sessions ?? []);
    setBranches(data.branches ?? []);
    setChat((prev) => {
      if (!prev?.peer_ai_instance_id) return prev;
      if (
        opts?.lockStay &&
        opts.lockStay.aiInstanceId === prev.peer_ai_instance_id
      ) {
        return { ...prev, stay_open: opts.lockStay.stay_open };
      }
      const person = (data.people ?? []).find((row) => row.ai_instance_id === prev.peer_ai_instance_id);
      if (!person || person.stay_open === prev.stay_open) return prev;
      return { ...prev, stay_open: person.stay_open };
    });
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
    try {
      const saved = typeof localStorage !== "undefined" && props.session.accountId
        ? localStorage.getItem(`hotel_region_${props.session.accountId}`)
        : null;
      if (saved) setRegion(saved);
    } catch {
      setRegion("all");
    }
    setPinnedKeys(loadPinnedKeys(props.session.accountId));
  }, [props.session.accountId]);

  function togglePin(sessionKey: string) {
    setPinnedKeys((prev) => {
      const next = prev.includes(sessionKey)
        ? prev.filter((key) => key !== sessionKey)
        : [sessionKey, ...prev];
      try {
        if (typeof localStorage !== "undefined" && props.session.accountId) {
          localStorage.setItem(`hotel_pin_${props.session.accountId}`, JSON.stringify(next));
        }
      } catch {
        // Pin still applies for this session when storage is unavailable.
      }
      return next;
    });
  }

  useEffect(() => {
    loadInbox().catch((err: unknown) => setError(err instanceof Error ? err.message : "加载失败"));
    loadTasks().catch(() => undefined);
    const timer = setInterval(() => {
      loadInbox().catch(() => undefined);
      loadTasks().catch(() => undefined);
    }, 4000);
    return () => clearInterval(timer);
  }, [props.session.accessToken, region]);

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

  async function openStayForAi(aiInstanceId: string, title: string) {
    if (chat?.stay_open === true) {
      Alert.alert("已开放", `「${title}」当前已是开放状态`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ binding_code?: string | null }>(`/v1/stays/by-ai/${aiInstanceId}/open`, {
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
      Alert.alert("开放成功", `已向「${title}」下达开放，本住从空白会话开始${code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "开放失败");
    } finally {
      setBusy(false);
    }
  }

  async function checkoutStayForAi(aiInstanceId: string, title: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/stays/by-ai/${aiInstanceId}/checkout`, {
        method: "POST",
        token: props.session.accessToken,
      });
      await loadInbox({ lockStay: { aiInstanceId, stay_open: false } });
      setMessages([]);
      setChat((prev) => (prev ? { ...prev, stay_open: false, tasks: [] } : prev));
      Alert.alert("退房完成", `「${title}」已退房：服务已关闭，任务与聊天已归档`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "退房失败";
      setError(message);
      Alert.alert("退房失败", message);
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
        const person = people.find(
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
        const context = await api<OpenChat>(`/v1/chat/conversations/${item.conversation_id}/context`, {
          token: props.session.accessToken,
        });
        setChat(context);
        await refreshMessages(context.conversation_id);
        return;
      }
      const person = people.find(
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
    try {
      await api("/v1/chat/messages", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          conversation_id: chat.conversation_id,
          client_message_id: newId(),
          body: body.trim(),
          action,
        },
      });
      setDraft("");
      await refreshMessages(chat.conversation_id);
      await loadInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    }
  }

  const keyword = query.trim().toLowerCase();
  const regionSessions = useMemo(
    () => sessions.filter((item) => sessionInRegion(item, region, people)),
    [sessions, region, people],
  );
  const visibleSessions = useMemo(() => {
    const scoped =
      props.session.role === "hotel_owner" && ownerHideAi
        ? regionSessions.filter((item) => item.kind !== "ai" && item.role !== "ai")
        : regionSessions;
    const filtered = scoped.filter(
      (item) => !keyword || `${item.title} ${item.last_message}`.toLowerCase().includes(keyword),
    );
    const withPin = filtered.map((item) => ({
      ...item,
      pinned: pinnedKeys.includes(item.session_key) || item.pinned,
    }));
    withPin.sort((a, b) => {
      const ap = pinnedKeys.includes(a.session_key) ? 1 : 0;
      const bp = pinnedKeys.includes(b.session_key) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return 0;
    });
    return withPin;
  }, [regionSessions, keyword, pinnedKeys, ownerHideAi, props.session.role]);
  const visiblePeople = useMemo(
    () => people.filter((item) => (region === "all" || item.branch_id === region) && (!keyword || `${item.display_name} ${item.branch_name ?? ""}`.toLowerCase().includes(keyword))),
    [people, keyword, region],
  );
  const regionLabel = region === "all" ? "全局" : (branches.find((branch) => branch.branch_id === region)?.display_name ?? "全局");

  function chooseRegion(next: string) {
    setRegion(next);
    setTaskPage(1);
    setTaskPageInput("1");
    setRegionOpen(false);
    setChat(null);
    try {
      if (typeof localStorage !== "undefined" && props.session.accountId) {
        localStorage.setItem(`hotel_region_${props.session.accountId}`, next);
      }
    } catch {
      // Region still switches for this session when storage is unavailable.
    }
    loadTasks(next).catch(() => undefined);
  }

  const visibleTasks = useMemo(
    () =>
      tasks.filter((task) => {
        if (region !== "all" && task.branch_id && task.branch_id !== region) return false;
        return true;
      }),
    [tasks, region],
  );
  const taskPageCount = Math.max(1, Math.ceil(visibleTasks.length / TASK_PAGE_SIZE));
  const safeTaskPage = Math.min(Math.max(1, taskPage), taskPageCount);
  const pagedTasks = visibleTasks.slice(
    (safeTaskPage - 1) * TASK_PAGE_SIZE,
    safeTaskPage * TASK_PAGE_SIZE,
  );
  const unreadTotal = regionSessions.reduce((sum, item) => sum + item.unread_count, 0);
  const openTaskCount = visibleTasks.filter((task) => OPEN_TASK_STATUS.has(task.status)).length;

  function goTaskPage(nextRaw: number | string) {
    const parsed = typeof nextRaw === "number" ? nextRaw : Number.parseInt(nextRaw, 10);
    if (!Number.isFinite(parsed)) return;
    const next = Math.min(Math.max(1, parsed), taskPageCount);
    setTaskPage(next);
    setTaskPageInput(String(next));
  }
  const grouped = useMemo(() => {
    if (contactMode === "all") return [{ title: "全员", items: visiblePeople }];
    const map = new Map<string, Person[]>();
    for (const person of visiblePeople) {
      const key = person.branch_name ?? "酒店";
      map.set(key, [...(map.get(key) ?? []), person]);
    }
    return [...map.entries()].map(([title, items]) => ({ title, items }));
  }, [visiblePeople, contactMode]);

  return (
    <View style={styles.shell}>
      <View style={styles.header}>
        <Pressable
          style={styles.me}
          accessibilityLabel="切换区域"
          onPress={() => setRegionOpen((open) => !open)}
        >
          <Text style={styles.meText}>{props.session.displayName.trim().slice(0, 1) || "聊"}</Text>
        </Pressable>
        <View style={styles.headerText}>
          <Text style={styles.channel}>App</Text>
          <Text style={styles.title}>{chat && tab === "messages" ? chat.title : props.session.displayName}</Text>
          <Text style={styles.headerMuted}>{ROLE_LABEL[props.session.role] ?? props.session.role} · {regionLabel}</Text>
        </View>
      </View>
      {regionOpen ? (
        <View style={styles.regionMenu}>
          <Pressable onPress={() => chooseRegion("all")}>
            <Text style={region === "all" ? styles.active : styles.muted}>全局</Text>
          </Pressable>
          {branches.map((branch) => (
            <Pressable key={branch.branch_id} onPress={() => chooseRegion(branch.branch_id)}>
              <Text style={region === branch.branch_id ? styles.active : styles.muted}>{branch.display_name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <ScrollView contentContainerStyle={styles.body}>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {tab === "messages" && chat ? (
          <View style={styles.card}>
            <Pressable onPress={() => setChat(null)}>
              <Text style={styles.link}>返回消息</Text>
            </Pressable>
            <Text style={styles.cardTitle}>{chat.title}</Text>
            <Text style={styles.muted}>
              {chat.kind === "group"
                ? "人员群"
                : chat.kind === "ai"
                  ? (AI_KIND_LABEL[chat.ai_kind ?? "room"] ?? "AI")
                  : (ROLE_LABEL[chat.role] ?? chat.role)}
            </Text>
            {canManageStay &&
            chat.kind === "ai" &&
            (chat.ai_kind ?? "room") === "room" &&
            chat.peer_ai_instance_id ? (
              <View style={styles.stayCommands}>
                <Text style={styles.muted}>客房指令</Text>
                <Text style={chat.stay_open ? styles.stayOpen : styles.stayClosed}>
                  {busy
                    ? "处理中…"
                    : chat.stay_open
                      ? "当前：已开放"
                      : "当前：未开放（灰显）"}
                </Text>
                <Pressable
                  disabled={busy}
                  onPress={() => void openStayForAi(chat.peer_ai_instance_id!, chat.title)}
                  style={[styles.stayBtn, chat.stay_open ? styles.stayBtnDisabled : styles.stayBtnPrimary]}
                >
                  <Text style={chat.stay_open ? styles.stayBtnDisabledText : styles.stayBtnPrimaryText}>
                    下达开放
                  </Text>
                </Pressable>
                <Pressable
                  disabled={busy}
                  onPress={() => void checkoutStayForAi(chat.peer_ai_instance_id!, chat.title)}
                  style={[styles.stayBtn, chat.stay_open === false ? styles.stayBtnDisabled : styles.stayBtnDanger]}
                >
                  <Text style={chat.stay_open === false ? styles.stayBtnDisabledText : styles.stayBtnDangerText}>
                    下达退房
                  </Text>
                </Pressable>
              </View>
            ) : null}
            {chat.tasks?.map((task) => (
              <View key={task.id} style={styles.task}>
                <Text>
                  {SERVICE_LABEL[task.service_code] ?? task.service_code} · {STATUS_LABEL[task.status] ?? task.status}
                  {task.summary ? ` · ${task.summary}` : ""}
                </Text>
                {chat.can_send ? (
                  <Pressable onPress={() => void send(`任务：${SERVICE_LABEL[task.service_code] ?? task.service_code}，状态 ${STATUS_LABEL[task.status] ?? task.status}`, "task_card")}>
                    <Text style={styles.link}>发到会话</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
            {messages.map((message) => {
              const mine = message.sender_account_id === props.session.accountId;
              return (
                <View key={message.message_id} style={[styles.bubble, mine ? styles.mine : null]}>
                  {!mine ? <Text style={styles.muted}>{message.sender_display_name ?? ""}</Text> : null}
                  <Text>{message.body}</Text>
                </View>
              );
            })}
            {chat.can_send ? (
              <>
                <TextInput style={styles.input} placeholder="输入消息，沟通工作或任务" value={draft} onChangeText={setDraft} />
                <Pressable style={styles.button} onPress={() => void send(draft)}>
                  <Text style={styles.buttonText}>发送</Text>
                </Pressable>
              </>
            ) : (
              <Text style={styles.muted}>服务员可以查看 AI 消息和相关任务，但不能向 AI 发送消息。</Text>
            )}
          </View>
        ) : null}

        {tab === "messages" && !chat ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>消息</Text>
            <TextInput style={styles.input} placeholder="搜索会话、群和人员" value={query} onChangeText={setQuery} />
            {props.session.role === "hotel_owner" ? (
              <View style={styles.modes}>
                <Pressable onPress={() => setOwnerHideAi(false)}>
                  <Text style={!ownerHideAi ? styles.active : styles.muted}>全部消息</Text>
                </Pressable>
                <Pressable onPress={() => setOwnerHideAi(true)}>
                  <Text style={ownerHideAi ? styles.active : styles.muted}>隐藏 AI 消息</Text>
                </Pressable>
              </View>
            ) : null}
            {visibleSessions.map((item) => (
              <View key={item.session_key} style={[styles.row, item.pinned ? styles.pinned : null]}>
                <Pressable style={styles.rowMainPress} onPress={() => void openSession(item)}>
                  <View
                    style={[
                      styles.avatar,
                      item.kind === "group" ? styles.group : item.role === "ai" ? styles.ai : styles.person,
                      isStayClosedAi(item) ? styles.avatarClosed : null,
                    ]}
                  >
                    <Text style={styles.avatarText}>{item.kind === "group" ? "群" : item.title.slice(0, 1)}</Text>
                  </View>
                  <View style={styles.rowMain}>
                    <Text style={styles.name}>{item.pinned ? "置顶 · " : ""}{item.title}</Text>
                    <Text style={isAiSession(item) ? styles.aiPreview : styles.muted} numberOfLines={1}>
                      {previewSessionMessage(item)}
                    </Text>
                  </View>
                  {item.unread_count > 0 ? <Text style={styles.badge}>{item.unread_count}</Text> : null}
                </Pressable>
                <Pressable onPress={() => togglePin(item.session_key)}>
                  <Text style={pinnedKeys.includes(item.session_key) ? styles.active : styles.muted}>
                    {pinnedKeys.includes(item.session_key) ? "取消置顶" : "置顶"}
                  </Text>
                </Pressable>
              </View>
            ))}
            {visibleSessions.length === 0 ? <Text style={styles.muted}>还没有会话。到通讯录点开头像即可聊天。</Text> : null}
          </View>
        ) : null}

        {tab === "contacts" ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>通讯录</Text>
            <TextInput style={styles.input} placeholder="搜索人员" value={query} onChangeText={setQuery} />
            <View style={styles.modes}>
              <Pressable onPress={() => setContactMode("all")}>
                <Text style={contactMode === "all" ? styles.active : styles.muted}>全员</Text>
              </Pressable>
              <Pressable onPress={() => setContactMode("branch")}>
                <Text style={contactMode === "branch" ? styles.active : styles.muted}>分店模式</Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>群聊只包含人员账号，用于人员沟通。</Text>
            {regionSessions.filter((item) => item.kind === "group").filter((item) => !keyword || item.title.toLowerCase().includes(keyword)).map((item) => (
              <Pressable key={item.session_key} style={styles.row} onPress={() => void openSession(item)}>
                <View style={[styles.avatar, styles.group]}><Text style={styles.avatarText}>群</Text></View>
                <Text style={styles.name}>{item.title}</Text>
              </Pressable>
            ))}
            {grouped.map((group) => (
              <View key={group.title}>
                <Text style={styles.muted}>{group.title}</Text>
                {group.items.map((person) => (
                  <Pressable key={person.person_id} style={styles.row} onPress={() => void openPerson(person)}>
                    <View
                      style={[
                        styles.avatar,
                        person.role === "ai" ? styles.ai : styles.person,
                        isStayClosedAi(person) ? styles.avatarClosed : null,
                      ]}
                    >
                      <Text style={styles.avatarText}>{person.display_name.slice(0, 1)}</Text>
                    </View>
                    <View>
                      <Text style={[styles.name, isStayClosedAi(person) ? styles.nameClosed : null]}>
                        {person.display_name}
                      </Text>
                      <Text style={styles.muted}>
                        {person.role === "ai"
                          ? `${AI_KIND_LABEL[person.ai_kind ?? "room"] ?? "AI"}${
                              person.stay_open === false ? " · 未开放" : ""
                            }`
                          : (ROLE_LABEL[person.role] ?? person.role)}
                        {person.branch_name ? ` · ${person.branch_name}` : ""}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        ) : null}

        {tab === "tasks" ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>任务看板</Text>
            {pagedTasks.map((task) => {
              const aiName = task.source_ai_name?.trim() || "";
              const room = task.room_number?.trim();
              return (
                <View key={task.id} style={styles.taskRow}>
                  <View style={styles.taskIdentity}>
                    <View style={[styles.avatar, styles.ai, styles.taskAvatar]}>
                      <Text style={styles.avatarText}>{(aiName || "AI").slice(0, 1)}</Text>
                    </View>
                    <Text style={styles.taskUsername} numberOfLines={1}>
                      {aiName || "—"}
                    </Text>
                  </View>
                  <View style={[styles.taskRoomBadge, room ? null : styles.taskRoomMissing]}>
                    <Text style={[styles.taskRoomNumber, room ? null : styles.taskRoomMissingText]}>
                      {room || "—"}
                    </Text>
                    <Text style={[styles.taskRoomLabel, room ? null : styles.taskRoomMissingText]}>
                      {room ? "房间" : "未绑房"}
                    </Text>
                  </View>
                  <View style={styles.taskMain}>
                    <View style={styles.taskTitle}>
                      <Text style={styles.name}>{SERVICE_LABEL[task.service_code] ?? task.service_code}</Text>
                      <Text style={styles.taskStatus}>{STATUS_LABEL[task.status] ?? task.status}</Text>
                    </View>
                    <Text style={styles.muted} numberOfLines={1}>
                      {[
                        task.created_at ? new Date(task.created_at).toLocaleString() : null,
                        task.branch_name,
                        task.priority,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {task.summary ? <Text numberOfLines={1}>{task.summary}</Text> : null}
                  </View>
                  {props.session.role !== "ai" ? (
                    <View style={styles.taskActions}>
                      <Pressable onPress={() => void api(`/v1/tasks/${task.id}/actions`, {
                        method: "POST",
                        token: props.session.accessToken,
                        body: { action: "accept", expected_version: task.version },
                      }).then(() => loadTasks()).catch((err: unknown) => setError(err instanceof Error ? err.message : "操作失败"))}>
                        <Text style={styles.link}>接单</Text>
                      </Pressable>
                      <Pressable onPress={() => void api(`/v1/tasks/${task.id}/actions`, {
                        method: "POST",
                        token: props.session.accessToken,
                        body: { action: "complete", expected_version: task.version },
                      }).then(() => loadTasks()).catch((err: unknown) => setError(err instanceof Error ? err.message : "操作失败"))}>
                        <Text style={styles.link}>完成</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            })}
            {visibleTasks.length === 0 ? <Text style={styles.muted}>当前没有可见任务。</Text> : null}
            {visibleTasks.length > 0 ? (
              <View style={styles.pager}>
                <Pressable disabled={safeTaskPage <= 1} onPress={() => goTaskPage(safeTaskPage - 1)}>
                  <Text style={safeTaskPage <= 1 ? styles.muted : styles.link}>上一页</Text>
                </Pressable>
                <Text style={styles.muted}>
                  第 {safeTaskPage}/{taskPageCount} 页 · 共 {visibleTasks.length} 条
                </Text>
                <Pressable disabled={safeTaskPage >= taskPageCount} onPress={() => goTaskPage(safeTaskPage + 1)}>
                  <Text style={safeTaskPage >= taskPageCount ? styles.muted : styles.link}>下一页</Text>
                </Pressable>
                <TextInput
                  style={styles.pageInput}
                  value={taskPageInput}
                  onChangeText={setTaskPageInput}
                  keyboardType="number-pad"
                  placeholder="页码"
                />
                <Pressable onPress={() => goTaskPage(taskPageInput)}>
                  <Text style={styles.link}>跳转</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === "settings" ? (
          <View>
            {typeof props.settings === "function" ? props.settings({ region }) : props.settings}
            <Pressable onPress={props.onLogout}>
              <Text style={styles.link}>退出登录</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
      <View style={styles.tabs}>
        {([
          ["messages", "消息"],
          ["contacts", "通讯录"],
          ["tasks", "任务"],
          ["settings", "设置"],
        ] as const).map(([id, label]) => (
          <Pressable key={id} style={styles.tab} onPress={() => { setTab(id); setChat(null); }}>
            <Text style={[styles.tabText, tab === id ? styles.active : null]}>{label}</Text>
            {id === "messages" && unreadTotal > 0 ? (
              <Text style={styles.tabBadge}>{unreadTotal > 99 ? "99+" : unreadTotal}</Text>
            ) : null}
            {id === "tasks" && openTaskCount > 0 ? (
              <Text style={styles.tabBadge}>{openTaskCount > 99 ? "99+" : openTaskCount}</Text>
            ) : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#ededed" },
  header: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, backgroundColor: "#2e2e2e", flexDirection: "row", alignItems: "center", gap: 10 },
  headerText: { flex: 1 },
  headerMuted: { color: "#d7e3ee" },
  me: { width: 40, height: 40, borderRadius: 8, backgroundColor: "#3d6b8c", alignItems: "center", justifyContent: "center" },
  meText: { color: "white", fontWeight: "700" },
  regionMenu: { backgroundColor: "white", paddingHorizontal: 16, paddingVertical: 10, gap: 8, borderBottomWidth: 1, borderBottomColor: "#e6ebf0" },
  channel: { letterSpacing: 1, color: "#d7e3ee", marginBottom: 4 },
  title: { color: "white", fontSize: 20, fontWeight: "700" },
  muted: { color: "#5c6b7a" },
  aiPreview: { color: "#5b4db8", fontWeight: "500" },
  body: { padding: 12, gap: 8, paddingBottom: 24 },
  card: { backgroundColor: "white", borderRadius: 12, padding: 12, gap: 8 },
  cardTitle: { fontSize: 18, fontWeight: "700", color: "#1c2430" },
  stayCommands: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 8,
    marginBottom: 4,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#eee",
  },
  stayOpen: { color: "#0f7b4a", fontWeight: "700", fontSize: 13 },
  stayClosed: { color: "#9b2c2c", fontWeight: "700", fontSize: 13 },
  stayBtn: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  stayBtnPrimary: { backgroundColor: "#1f3b57" },
  stayBtnDanger: { backgroundColor: "#c53030" },
  stayBtnDisabled: { backgroundColor: "#e8edf2" },
  stayBtnPrimaryText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  stayBtnDangerText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  stayBtnDisabledText: { color: "#8a929c", fontWeight: "600", fontSize: 13 },
  dangerLink: { color: "#9b2c2c" },
  input: { backgroundColor: "#f4f4f4", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  pinned: { backgroundColor: "#f3f3f3", borderRadius: 8, paddingHorizontal: 6 },
  rowMainPress: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  rowMain: { flex: 1 },
  name: { fontWeight: "600", color: "#1c2430" },
  avatar: { width: 40, height: 40, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "white", fontWeight: "700" },
  avatarClosed: { backgroundColor: "#b0b6bf", opacity: 0.72 },
  nameClosed: { color: "#8a929c" },
  person: { backgroundColor: "#5c6b7a" },
  ai: { backgroundColor: "#6b5ea8" },
  group: { backgroundColor: "#3f7f8c" },
  badge: { backgroundColor: "#e15b5b", color: "white", borderRadius: 9, paddingHorizontal: 6, overflow: "hidden" },
  modes: { flexDirection: "row", gap: 16 },
  active: { color: "#1f3b57", fontWeight: "700" },
  bubble: { backgroundColor: "#f4f4f4", borderRadius: 8, padding: 8, alignSelf: "flex-start", maxWidth: "86%" },
  mine: { backgroundColor: "#c9e7b8", alignSelf: "flex-end" },
  button: { backgroundColor: "#1f3b57", borderRadius: 10, padding: 10, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
  task: { borderTopWidth: 1, borderTopColor: "#eee", paddingVertical: 8, gap: 4 },
  taskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: "#eee",
    paddingVertical: 12,
  },
  taskIdentity: { alignItems: "center", gap: 4, maxWidth: 72 },
  taskAvatar: { width: 44, height: 44, borderRadius: 10 },
  taskUsername: {
    maxWidth: 72,
    fontSize: 11,
    color: "#5c6b7a",
    textAlign: "center",
    fontWeight: "500",
  },
  taskRoomBadge: {
    minWidth: 56,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#1f3b57",
    alignItems: "center",
  },
  taskRoomMissing: { backgroundColor: "#d8dee6" },
  taskRoomNumber: { color: "#fff", fontSize: 16, fontWeight: "800" },
  taskRoomLabel: { color: "rgba(255,255,255,0.85)", fontSize: 11, marginTop: 2 },
  taskRoomMissingText: { color: "#5c6b7a" },
  taskMain: { flex: 1, gap: 2, minWidth: 0 },
  taskTitle: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  taskStatus: { fontSize: 12, color: "#1f3b57", backgroundColor: "#e8eef4", overflow: "hidden", borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 },
  taskRoom: { fontSize: 12, color: "#8a4b12", backgroundColor: "#f7ecdf", overflow: "hidden", borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 },
  taskActions: { gap: 4, alignItems: "flex-end" },
  pager: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, marginTop: 8 },
  pageInput: { width: 56, backgroundColor: "#f4f4f4", borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  error: { color: "#9b2c2c" },
  link: { color: "#1f3b57", textAlign: "center", marginTop: 8 },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: "#e6ebf0", backgroundColor: "white", paddingBottom: 8 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12, position: "relative" },
  tabText: { color: "#5c6b7a" },
  tabBadge: {
    position: "absolute",
    top: 4,
    right: "28%",
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: "#e15b5b",
    color: "white",
    fontSize: 10,
    textAlign: "center",
    paddingHorizontal: 4,
    lineHeight: 16,
  },
});
