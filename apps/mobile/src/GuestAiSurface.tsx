import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, apiTurnStream } from "./api";

type GuestSession = {
  accessToken: string;
  role: string;
  displayName: string;
  hotelId: string | null;
  branchId: string | null;
  roomId?: string;
};

type ChatTurn = { id: string; role: "guest" | "ai"; body: string };

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  room_id: string | null;
};

type NoticeItem = {
  id: string;
  kind: "service" | "hotel";
  text: string;
};

const SERVICE_LABEL: Record<string, string> = {
  delivery: "客房送物",
  cleaning: "客房清扫",
  dining: "餐饮送餐",
  repair: "维修报修",
  question: "酒店咨询",
  guest_service: "客房服务",
};

const ACTIVE_STATUS = new Set([
  "pending_confirm",
  "pending_accept",
  "in_service",
  "manual_handle",
  "pending_review",
]);

const STATUS_HINT: Record<string, string> = {
  pending_confirm: "待确认",
  pending_accept: "已派遣·待接单",
  in_service: "服务中",
  manual_handle: "人工处理中",
  pending_review: "待您确认",
};

const HOTEL_NOTICES: NoticeItem[] = [
  { id: "hotel-quiet", kind: "hotel", text: "酒店通知：23:00–07:00 请保持安静" },
];

function avatarLetter(name: string): string {
  return name.trim().slice(0, 1) || "A";
}

export function GuestAiSurface(props: { session: GuestSession; onLogout: () => void }) {
  const isGuest = props.session.role === "guest";
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "ai",
      body: isGuest
        ? "您好，我是房间 AI。外出时也可继续点餐、报修或咨询。"
        : "您好，我是本房 AI 服务员。直接告诉我需要什么即可。",
    },
  ]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noticeIndex, setNoticeIndex] = useState(0);

  async function loadTasks() {
    const data = await api<{ items: TaskItem[] }>("/v1/tasks", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: props.session.branchId,
        room_id: props.session.roomId ?? undefined,
      },
    });
    setTasks(data.items ?? []);
  }

  useEffect(() => {
    loadTasks().catch(() => undefined);
    const timer = setInterval(() => {
      loadTasks().catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId, props.session.roomId]);

  const notices = useMemo(() => {
    const roomId = props.session.roomId;
    const serviceNotices: NoticeItem[] = tasks
      .filter((task) => ACTIVE_STATUS.has(task.status))
      .filter((task) => !roomId || !task.room_id || task.room_id === roomId)
      .map((task) => ({
        id: task.id,
        kind: "service" as const,
        text: `${SERVICE_LABEL[task.service_code] ?? task.service_code} · ${STATUS_HINT[task.status] ?? task.status}`,
      }));
    return [...serviceNotices, ...HOTEL_NOTICES];
  }, [tasks, props.session.roomId]);

  useEffect(() => {
    if (notices.length <= 1) {
      setNoticeIndex(0);
      return;
    }
    const timer = setInterval(() => {
      setNoticeIndex((current) => (current + 1) % notices.length);
    }, 4000);
    return () => clearInterval(timer);
  }, [notices.length]);

  async function send() {
    const content = text.trim();
    if (!content || busy) return;
    setBusy(true);
    setError(null);
    const thinkingId = `t-${Date.now()}`;
    setTurns((rows) => [
      ...rows,
      { id: `g-${Date.now()}`, role: "guest", body: content },
      { id: thinkingId, role: "ai", body: "稍等，正在安排…" },
    ]);
    setText("");
    try {
      const res = await apiTurnStream({
        token: props.session.accessToken,
        body: {
          hotel_id: props.session.hotelId,
          branch_id: props.session.branchId,
          room_id: props.session.roomId,
          text: content,
        },
        onDelta: (replyText) => {
          setTurns((rows) =>
            rows.map((row) => (row.id === thinkingId ? { ...row, body: replyText } : row)),
          );
        },
      });
      const reply =
        res.intent?.reply_text ??
        res.knowledge?.reply_text ??
        res.safety?.reply_text ??
        res.reply_text ??
        "已收到，正在为您安排。";
      setTurns((rows) =>
        rows.map((row) => (row.id === thinkingId ? { ...row, body: reply } : row)),
      );
      void loadTasks().catch(() => undefined);
    } catch (err) {
      setTurns((rows) => rows.filter((row) => row.id !== thinkingId));
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  }

  const currentNotice = notices[noticeIndex] ?? notices[0];

  return (
    <View style={styles.shell}>
      <View style={styles.head}>
        <View style={styles.identity}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{avatarLetter(props.session.displayName)}</Text>
          </View>
          <View>
            <Text style={styles.title}>{props.session.displayName}</Text>
            <Text style={styles.sub}>{isGuest ? "旅客远程 · 单页" : "客房 AI · 对客单页"}</Text>
          </View>
        </View>
        <Pressable onPress={props.onLogout}>
          <Text style={styles.logout}>退出</Text>
        </Pressable>
      </View>

      <View style={styles.stage}>
        <ScrollView style={styles.messages} contentContainerStyle={styles.messagesBody}>
          {turns.map((turn) => (
            <View key={turn.id} style={[styles.row, turn.role === "guest" ? styles.rowMine : null]}>
              {turn.role === "ai" ? (
                <View style={[styles.avatar, styles.avatarMini]}>
                  <Text style={styles.avatarText}>{avatarLetter(props.session.displayName)}</Text>
                </View>
              ) : null}
              <View style={[styles.bubble, turn.role === "guest" ? styles.bubbleMine : styles.bubbleAi]}>
                <Text>{turn.body}</Text>
              </View>
            </View>
          ))}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
        <View style={styles.figure}>
          <Text style={styles.figureLetter}>{avatarLetter(props.session.displayName)}</Text>
          <Text style={styles.figureLabel}>AI 形象</Text>
        </View>
      </View>

      {currentNotice ? (
        <View style={[styles.ticker, currentNotice.kind === "service" ? styles.tickerService : styles.tickerHotel]}>
          <Text style={styles.tickerLabel}>{currentNotice.kind === "service" ? "本房服务" : "酒店公告"}</Text>
          <Text style={styles.tickerText} numberOfLines={2}>
            {currentNotice.text}
          </Text>
          {notices.length > 1 ? (
            <Text style={styles.tickerCount}>
              {noticeIndex + 1}/{notices.length}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="直接说需求，例如：送两瓶水"
          multiline
        />
        <Pressable style={styles.send} disabled={busy || !text.trim()} onPress={() => void send()}>
          <Text style={styles.sendText}>发送</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#ededed" },
  head: {
    backgroundColor: "#2e2e2e",
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  identity: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: "#3d7ea6",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarMini: { width: 28, height: 28 },
  avatarText: { color: "white", fontWeight: "700" },
  title: { color: "white", fontWeight: "700", fontSize: 16 },
  sub: { color: "#c8c8c8", fontSize: 12 },
  logout: { color: "#9ad0a8" },
  stage: { flex: 1, flexDirection: "row" },
  messages: { flex: 1 },
  messagesBody: { padding: 12, gap: 10 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 10 },
  rowMine: { justifyContent: "flex-end" },
  bubble: { maxWidth: "78%", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  bubbleAi: { backgroundColor: "white" },
  bubbleMine: { backgroundColor: "#c9e7b8" },
  figure: {
    width: 88,
    margin: 10,
    borderRadius: 16,
    backgroundColor: "#dbe7f2",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  figureLetter: { fontSize: 28, fontWeight: "700", color: "#1f3b57" },
  figureLabel: { fontSize: 12, color: "#5c6b7a" },
  ticker: {
    marginHorizontal: 10,
    marginBottom: 8,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  tickerService: { backgroundColor: "#fff4d6" },
  tickerHotel: { backgroundColor: "#e8f1fb" },
  tickerLabel: { fontSize: 12, fontWeight: "700", color: "#1f3b57" },
  tickerText: { flex: 1, fontSize: 13, color: "#1c2430" },
  tickerCount: { fontSize: 11, color: "#5c6b7a" },
  composer: {
    backgroundColor: "white",
    borderTopWidth: 1,
    borderTopColor: "#e6ebf0",
    padding: 10,
    gap: 8,
  },
  input: {
    minHeight: 56,
    borderWidth: 1,
    borderColor: "#d5dbe3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: "top",
  },
  send: {
    alignSelf: "flex-end",
    backgroundColor: "#1f3b57",
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sendText: { color: "white", fontWeight: "600" },
  error: { color: "#9b2c2c", marginTop: 8 },
});
