import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, apiTurnStream } from "./api";
import {
  canUseBrowserVoice,
  createStreamingSpeaker,
  PcmMicStreamer,
  prepareAsrSession,
  releaseSharedVoiceSocket,
  speakTextStream,
  type PreparedAsrSession,
} from "./voice";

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
  summary?: string | null;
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
  const [voiceInputOn, setVoiceInputOn] = useState(false);
  const [asrReady, setAsrReady] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [micDeviceLabel, setMicDeviceLabel] = useState("");
  const [micLevel, setMicLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [noticeIndex, setNoticeIndex] = useState(0);
  const micRef = useRef<PcmMicStreamer | null>(null);
  const asrRef = useRef<PreparedAsrSession | null>(null);
  const voiceInputOnRef = useRef(false);
  const busyRef = useRef(false);
  const lastAutoSentRef = useRef("");
  const pendingUtteranceRef = useRef<string | null>(null);
  const asrBootGenRef = useRef(0);
  const voiceSupported = canUseBrowserVoice();

  useEffect(() => {
    voiceInputOnRef.current = voiceInputOn;
  }, [voiceInputOn]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!voiceSupported) return;
    const token = props.session.accessToken;
    let cancelled = false;
    const bootGen = ++asrBootGenRef.current;

    const bootAsr = async () => {
      setAsrReady(false);
      try {
        asrRef.current?.close();
        asrRef.current = null;
        const session = await prepareAsrSession({
          token,
          onPartial: (partial) => {
            if (voiceInputOnRef.current) setText(partial);
          },
          onUtterance: (utterance) => {
            void autoSendUtterance(utterance);
          },
          onLost: (lostErr) => {
            if (cancelled || asrBootGenRef.current !== bootGen) return;
            setAsrReady(false);
            asrRef.current = null;
            if (voiceInputOnRef.current) {
              setError(lostErr.message || "语音识别中断，正在重连…");
            }
            // 后台自动重连识别通道
            setTimeout(() => {
              if (!cancelled && asrBootGenRef.current === bootGen) void bootAsr();
            }, 500);
          },
        });
        if (cancelled || asrBootGenRef.current !== bootGen) {
          session.close();
          return;
        }
        asrRef.current = session;
        if (voiceInputOnRef.current) session.setAcceptingMic(true);
        setAsrReady(true);
        setError((prev) => (prev && /语音|识别|麦克风/.test(prev) ? null : prev));
      } catch (err) {
        if (cancelled || asrBootGenRef.current !== bootGen) return;
        setAsrReady(false);
        asrRef.current = null;
        setError(err instanceof Error ? err.message : "语音识别预连接失败");
        setTimeout(() => {
          if (!cancelled && asrBootGenRef.current === bootGen) void bootAsr();
        }, 2_000);
      }
    };

    void bootAsr();
    return () => {
      cancelled = true;
      asrBootGenRef.current += 1;
      asrRef.current?.close();
      asrRef.current = null;
      void micRef.current?.stop();
      micRef.current = null;
      releaseSharedVoiceSocket();
    };
  }, [props.session.accessToken, voiceSupported]);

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
      .map((task) => {
        const label = SERVICE_LABEL[task.service_code] ?? task.service_code;
        const status = STATUS_HINT[task.status] ?? task.status;
        const summary = task.summary?.trim();
        return {
          id: task.id,
          kind: "service" as const,
          text: summary ? `${label} · ${status} · ${summary}` : `${label} · ${status}`,
        };
      });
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

  async function sendText(contentRaw: string) {
    const content = contentRaw.trim();
    if (!content || busyRef.current) return;
    setBusy(true);
    busyRef.current = true;
    setError(null);
    const thinkingId = `t-${Date.now()}`;
    setTurns((rows) => [
      ...rows,
      { id: `g-${Date.now()}`, role: "guest", body: content },
      { id: thinkingId, role: "ai", body: "稍等，正在安排…" },
    ]);
    setText("");
    let speaker: Awaited<ReturnType<typeof createStreamingSpeaker>> | null = null;
    // 播报时短暂停收麦，避免 AI 声回灌进识别造成发颤/抢麦
    const resumeMicAfterSpeak = voiceInputOnRef.current;
    if (resumeMicAfterSpeak) {
      asrRef.current?.setAcceptingMic(false);
    }
    if (voiceEnabled) {
      try {
        speaker = await createStreamingSpeaker({ token: props.session.accessToken });
      } catch {
        speaker = null;
      }
    }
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
          speaker?.pushCumulativeText(replyText);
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
      speaker?.pushCumulativeText(reply);
      if (speaker) {
        await speaker.finish().catch(async () => {
          await speakTextStream({ token: props.session.accessToken, text: reply });
        });
      } else if (voiceEnabled) {
        await speakTextStream({ token: props.session.accessToken, text: reply }).catch(() => undefined);
      }
      void loadTasks().catch(() => undefined);
    } catch (err) {
      speaker?.abort();
      setTurns((rows) => rows.filter((row) => row.id !== thinkingId));
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      if (resumeMicAfterSpeak && voiceInputOnRef.current) {
        asrRef.current?.setAcceptingMic(true);
      }
      setBusy(false);
      busyRef.current = false;
      const pending = pendingUtteranceRef.current;
      pendingUtteranceRef.current = null;
      if (pending && voiceInputOnRef.current) {
        void autoSendUtterance(pending);
      }
    }
  }

  async function autoSendUtterance(utterance: string) {
    const content = utterance.trim();
    if (!content || !voiceInputOnRef.current) return;
    if (content === lastAutoSentRef.current) return;
    if (busyRef.current) {
      pendingUtteranceRef.current = content;
      return;
    }
    lastAutoSentRef.current = content;
    setText("");
    await sendText(content);
    // 允许下一句（含相同措辞）再次自动发送
    lastAutoSentRef.current = "";
  }

  async function send() {
    await sendText(text);
  }

  async function startMicOnly() {
    if (!voiceSupported || voiceInputOnRef.current) return;
    setError(null);
    lastAutoSentRef.current = "";
    pendingUtteranceRef.current = null;

    const asr = asrRef.current;
    if (!asr || !asrReady) {
      setError("语音识别还在连接，请稍后再点开启");
      return;
    }

    // 立刻切 UI；按钮只负责开麦
    setVoiceInputOn(true);
    voiceInputOnRef.current = true;
    setMicLevel(0);
    setMicDeviceLabel("");
    asr.setAcceptingMic(true);

    const mic = new PcmMicStreamer();
    micRef.current = mic;
    let heardEnergy = false;
    const hearWatch = setTimeout(() => {
      if (voiceInputOnRef.current && !heardEnergy) {
        const name = micRef.current?.deviceLabel || "未知设备";
        setError(
          `当前跟到的是「${name}」，但几乎无声。请对照系统「声音 → 输入」是否同一只麦，并确认地址栏已允许麦克风`,
        );
      }
    }, 2500);
    try {
      await mic.start(
        (frame) => {
          asrRef.current?.pushPcm(frame);
        },
        (level01) => {
          setMicLevel(level01);
          if (!heardEnergy && level01 >= 0.02) {
            heardEnergy = true;
            clearTimeout(hearWatch);
            setError((prev) =>
              prev && /几乎无声|允许麦克风|声级计|系统当前/.test(prev) ? null : prev,
            );
          }
        },
        (label) => {
          setMicDeviceLabel(label);
        },
      );
      setMicDeviceLabel(mic.deviceLabel);
      if (!voiceInputOnRef.current) {
        clearTimeout(hearWatch);
        await mic.stop();
        micRef.current = null;
        asrRef.current?.setAcceptingMic(false);
        setMicLevel(0);
        setMicDeviceLabel("");
      }
    } catch (err) {
      clearTimeout(hearWatch);
      setVoiceInputOn(false);
      voiceInputOnRef.current = false;
      asrRef.current?.setAcceptingMic(false);
      setMicLevel(0);
      setMicDeviceLabel("");
      setError(err instanceof Error ? err.message : "无法开启麦克风");
      await micRef.current?.stop();
      micRef.current = null;
    }
  }

  async function stopMicOnly() {
    if (!voiceInputOnRef.current && !micRef.current) return;
    setVoiceInputOn(false);
    voiceInputOnRef.current = false;
    pendingUtteranceRef.current = null;
    asrRef.current?.setAcceptingMic(false);
    try {
      await micRef.current?.stop();
    } catch (err) {
      setError(err instanceof Error ? err.message : "关闭麦克风失败");
    } finally {
      micRef.current = null;
      setMicLevel(0);
      setMicDeviceLabel("");
    }
  }

  async function toggleVoiceInput() {
    if (voiceInputOnRef.current) {
      await stopMicOnly();
    } else {
      await startMicOnly();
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
          <Text style={styles.figureLabel}>
            {voiceInputOn ? "正在听…" : asrReady ? "识别已就绪" : voiceSupported ? "识别连接中…" : "AI 形象"}
          </Text>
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
          placeholder={voiceInputOn ? "正在听…说完会自动发送" : "直接说需求，例如：送两瓶水"}
          multiline
        />
        <View style={styles.actions}>
          <Pressable
            style={styles.toggle}
            onPress={() => setVoiceEnabled((v) => !v)}
          >
            <Text style={styles.toggleText}>{voiceEnabled ? "播报开" : "播报关"}</Text>
          </Pressable>
          {voiceSupported ? (
            <Pressable
              style={voiceInputOn ? styles.send : styles.ghost}
              disabled={!voiceInputOn && !asrReady}
              onPress={() => void toggleVoiceInput()}
            >
              <Text style={voiceInputOn ? styles.sendText : styles.ghostText}>
                {!asrReady && !voiceInputOn
                  ? "识别连接中…"
                  : voiceInputOn
                    ? "关闭语音输入"
                    : "开启语音输入"}
              </Text>
            </Pressable>
          ) : null}
          {!voiceInputOn ? (
            <Pressable style={styles.send} disabled={busy || !text.trim()} onPress={() => void send()}>
              <Text style={styles.sendText}>发送</Text>
            </Pressable>
          ) : null}
        </View>
        {voiceInputOn ? (
          <View style={styles.micMeterBlock}>
            <Text style={styles.listenHint} numberOfLines={1}>
              跟随系统输入：{micDeviceLabel || "获取中…"}
            </Text>
            <View style={styles.micMeterTrack}>
              <View style={[styles.micMeterFill, { width: `${Math.round(Math.min(1, micLevel) * 100)}%` }]} />
            </View>
            <Text style={styles.listenHint}>
              与系统「声音→输入」实时对齐；说话时音量条应跳动，停顿约 1 秒自动发送
            </Text>
          </View>
        ) : asrReady ? (
          <Text style={styles.listenHint}>语音识别已预连，点「开启语音输入」即可说话</Text>
        ) : voiceSupported ? (
          <Text style={styles.listenHint}>正在预连语音识别…</Text>
        ) : null}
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
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" },
  toggle: {
    backgroundColor: "#eef2f6",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  toggleText: { color: "#1f3b57", fontWeight: "600" },
  ghost: {
    backgroundColor: "#eef2f6",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  ghostText: { color: "#1f3b57", fontWeight: "600" },
  send: {
    backgroundColor: "#1f3b57",
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sendText: { color: "white", fontWeight: "600" },
  listenHint: { color: "#5c6b7a", fontSize: 12, marginTop: 2 },
  micMeterBlock: { gap: 6 },
  micMeterTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#e8eef4",
    overflow: "hidden",
  },
  micMeterFill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#2f6fed",
  },
  error: { color: "#9b2c2c", marginTop: 8 },
});
