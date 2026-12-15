import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "./api";
import { speakTextStream } from "./voice";

type MobileSession = {
  accessToken: string;
  displayName: string;
  hotelId: string | null;
  branchId: string | null;
};

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  room_id?: string | null;
  branch_name?: string | null;
  source_ai_name?: string | null;
  room_number?: string | null;
  summary?: string | null;
  created_at?: string | null;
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

function formatDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

/**
 * 播报 AI：任务列表字段与其它账号看板一致；详细播报只播一遍，串行不叠音。
 */
export function BroadcastAiSurface(props: { session: MobileSession; onLogout: () => void }) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [lastAnnounced, setLastAnnounced] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const seenRef = useRef(new Set<string>());
  const bootstrapped = useRef(false);
  const tickLockRef = useRef(false);
  const voiceEnabledRef = useRef(true);
  const announceChainRef = useRef(Promise.resolve());

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  async function loadTasks() {
    const data = await api<{ items: TaskItem[] }>("/v1/tasks", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: props.session.branchId,
      },
    });
    const items = data.items ?? [];
    setTasks(items);
    return items;
  }

  function buildAnnouncement(task: TaskItem): string {
    const service = SERVICE_LABEL[task.service_code] ?? task.service_code;
    const room = task.room_number ? `房间 ${task.room_number}` : task.room_id ? "客房" : "本店";
    const ai = task.source_ai_name ? `，来自 ${task.source_ai_name}` : "";
    const summary = task.summary?.trim();
    return summary
      ? `新任务提醒。${room}，${service}${ai}。${summary}。请相关同事尽快处理。`
      : `新任务提醒。${room}，${service}${ai}。请相关同事尽快处理。`;
  }

  function enqueueAnnounce(task: TaskItem) {
    const text = buildAnnouncement(task);
    // 有摘要的详细播报只播一遍；短叫号可播两遍
    const times = task.summary?.trim() ? 1 : 2;
    announceChainRef.current = announceChainRef.current
      .then(async () => {
        if (!voiceEnabledRef.current) return;
        setSpeaking(true);
        try {
          for (let i = 0; i < times; i += 1) {
            if (!voiceEnabledRef.current) break;
            await speakTextStream({ token: props.session.accessToken, text });
          }
          setLastAnnounced(text);
        } catch (err) {
          setError(err instanceof Error ? err.message : "播报失败");
        } finally {
          setSpeaking(false);
        }
      })
      .catch(() => undefined);
  }

  useEffect(() => {
    let cancelled = false;
    async function tick() {
      if (tickLockRef.current) return;
      tickLockRef.current = true;
      try {
        const items = await loadTasks();
        if (cancelled) return;
        if (!bootstrapped.current) {
          for (const item of items) seenRef.current.add(item.id);
          bootstrapped.current = true;
          return;
        }
        for (const item of items) {
          if (seenRef.current.has(item.id)) continue;
          seenRef.current.add(item.id);
          enqueueAnnounce(item);
        }
      } catch {
        // keep polling
      } finally {
        tickLockRef.current = false;
      }
    }
    void tick();
    const timer = setInterval(() => {
      void tick();
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId]);

  return (
    <View style={styles.shell}>
      <View style={styles.head}>
        <View>
          <Text style={styles.title}>{props.session.displayName}</Text>
          <Text style={styles.sub}>播报 AI · 任务列表</Text>
        </View>
        <View style={styles.headActions}>
          <Pressable onPress={() => setVoiceEnabled((v) => !v)}>
            <Text style={styles.link}>{voiceEnabled ? "播报开" : "播报关"}</Text>
          </Pressable>
          <Pressable onPress={props.onLogout}>
            <Text style={styles.link}>退出</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.banner}>
        <Text style={styles.bannerText}>
          {speaking
            ? "正在播报新任务…"
            : "监听本店新任务；详细播报只播一遍，多单排队逐条播报。"}
        </Text>
        {lastAnnounced ? <Text style={styles.bannerMuted}>最近：{lastAnnounced}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>

      <Text style={styles.sectionTitle}>当前任务{tasks.length ? ` · ${tasks.length}` : ""}</Text>
      <ScrollView contentContainerStyle={styles.list}>
        {tasks.length === 0 ? <Text style={styles.muted}>当前没有可见任务。</Text> : null}
        {tasks.map((task) => {
          const aiName = task.source_ai_name?.trim() || "";
          const room = task.room_number?.trim();
          return (
            <View key={task.id} style={styles.taskRow}>
              <View style={styles.identity}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{(aiName || "AI").slice(0, 1)}</Text>
                </View>
                <Text style={styles.username} numberOfLines={1}>
                  {aiName || "—"}
                </Text>
              </View>
              <View style={[styles.roomBadge, room ? null : styles.roomMissing]}>
                <Text style={[styles.roomNumber, room ? null : styles.roomMissingText]}>
                  {room || "—"}
                </Text>
                <Text style={[styles.roomLabel, room ? null : styles.roomMissingText]}>
                  {room ? "房间" : "未绑房"}
                </Text>
              </View>
              <View style={styles.taskMain}>
                <View style={styles.taskTitle}>
                  <Text style={styles.name}>{SERVICE_LABEL[task.service_code] ?? task.service_code}</Text>
                  <Text style={styles.taskStatus}>{STATUS_LABEL[task.status] ?? task.status}</Text>
                </View>
                <Text style={styles.meta} numberOfLines={2}>
                  {[
                    task.created_at ? formatDateTime(task.created_at) : null,
                    task.branch_name,
                    task.priority,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {task.summary ? <Text style={styles.summary}>{task.summary}</Text> : null}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#f5f7fa" },
  head: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#e6ebf0",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: { fontSize: 18, fontWeight: "700", color: "#1a1a1a" },
  sub: { marginTop: 2, color: "#6b7280", fontSize: 13 },
  headActions: { flexDirection: "row", gap: 14 },
  link: { color: "#2563eb", fontSize: 14 },
  banner: {
    margin: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#fed7aa",
  },
  bannerText: { color: "#9a3412", fontSize: 14 },
  bannerMuted: { marginTop: 6, color: "#a16207", fontSize: 12 },
  error: { marginTop: 6, color: "#b91c1c", fontSize: 12 },
  sectionTitle: {
    marginHorizontal: 16,
    marginBottom: 8,
    fontSize: 15,
    fontWeight: "600",
    color: "#374151",
  },
  list: { paddingHorizontal: 12, paddingBottom: 24, gap: 8 },
  taskRow: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#e5e7eb",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  identity: { alignItems: "center", gap: 4, maxWidth: 72 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#6b5ea8",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontWeight: "700", fontSize: 18 },
  username: {
    maxWidth: 72,
    fontSize: 11,
    color: "#5c6b7a",
    textAlign: "center",
    fontWeight: "500",
  },
  roomBadge: {
    minWidth: 56,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#1f3b57",
    alignItems: "center",
  },
  roomMissing: { backgroundColor: "#d8dee6" },
  roomNumber: { color: "#fff", fontSize: 16, fontWeight: "800" },
  roomLabel: { color: "rgba(255,255,255,0.85)", fontSize: 11, marginTop: 2 },
  roomMissingText: { color: "#5c6b7a" },
  taskMain: { flex: 1, gap: 4, minWidth: 0 },
  taskTitle: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  name: { fontSize: 16, fontWeight: "600", color: "#111827" },
  taskStatus: {
    fontSize: 12,
    color: "#1d4ed8",
    backgroundColor: "#dbeafe",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: "hidden",
  },
  meta: { color: "#6b7280", fontSize: 13 },
  summary: { color: "#374151", fontSize: 14, lineHeight: 20 },
  muted: { color: "#6b7280", fontSize: 13 },
});
