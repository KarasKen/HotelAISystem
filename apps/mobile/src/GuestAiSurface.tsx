import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, apiTurnStream } from "./api";
import {
  canUseBrowserVoice,
  createStreamingSpeaker,
  PcmMicStreamer,
  prepareAsrSession,
  primeMicrophoneAccess,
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
  stayId?: string;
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

function welcomeFor(aiKind: string | undefined, isGuest: boolean): string {
  if (isGuest) return "您好，我是房间 AI。外出时也可继续点餐、报修或咨询。";
  if (aiKind === "front_desk") {
    return "您好，我是酒店前台 AI。可以为您介绍酒店设施、餐饮与周边；客房送物请联系房间里的客房 AI。";
  }
  return "您好，我是本房 AI 服务员。直接告诉我需要什么即可。";
}

function subtitleFor(aiKind: string | undefined, isGuest: boolean): string {
  if (isGuest) return "旅客远程 · 单页";
  if (aiKind === "front_desk") return "前台 AI · 接待单页";
  return "客房 AI · 对客单页";
}

export function GuestAiSurface(props: {
  session: GuestSession;
  onLogout: () => void;
  /** room | front_desk；播报 AI 不走本页 */
  aiKind?: string;
  /** 客房 AI：是否已开放住次 */
  stayOpen?: boolean | null;
}) {
  const isGuest = props.session.role === "guest";
  const aiKind = props.aiKind ?? "room";
  // 未明确开放也视为关闭，避免未开放却能开麦
  const stayClosed = aiKind === "room" && props.stayOpen !== true;
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "ai",
      body: stayClosed
        ? "本房尚未开放住次，智能服务暂未接通。请前台或经理开放后再使用。"
        : welcomeFor(aiKind, isGuest),
    },
  ]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [voiceInputOn, setVoiceInputOn] = useState(false);
  const [asrReady, setAsrReady] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [micDeviceLabel, setMicDeviceLabel] = useState("");
  const [micLevel, setMicLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [noticeIndex, setNoticeIndex] = useState(0);
  const micRef = useRef<PcmMicStreamer | null>(null);
  const asrRef = useRef<PreparedAsrSession | null>(null);
  const voiceInputOnRef = useRef(false);
  const heardEnergyRef = useRef(false);
  const busyRef = useRef(false);
  const lastAutoSentRef = useRef("");
  const pendingUtteranceRef = useRef<string | null>(null);
  const asrBootGenRef = useRef(0);
  const speakerRef = useRef<Awaited<ReturnType<typeof createStreamingSpeaker>> | null>(null);
  const turnAbortRef = useRef<AbortController | null>(null);
  const aiSpeakingRef = useRef(false);
  const bargeHoldRef = useRef(0);
  const activeTurnIdRef = useRef<string | null>(null);
  const voiceSupported = canUseBrowserVoice();

  function onWarmLevel(level01: number) {
    if (!voiceInputOnRef.current) return;
    setMicLevel(level01);
    if (!heardEnergyRef.current && level01 >= 0.02) {
      heardEnergyRef.current = true;
      setError((prev) => (prev && /几乎无声|允许麦克风|声级计|系统当前/.test(prev) ? null : prev));
    }
    if (aiSpeakingRef.current && level01 >= 0.12) {
      bargeHoldRef.current += 1;
      if (bargeHoldRef.current >= 3) {
        bargeHoldRef.current = 0;
        interruptAi("barge");
      }
    } else {
      bargeHoldRef.current = 0;
    }
  }

  useEffect(() => {
    voiceInputOnRef.current = voiceInputOn;
  }, [voiceInputOn]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!voiceSupported) return;

    // 退房：断开语音通道；开房后再预连。按钮只负责开/关麦。
    if (stayClosed) {
      const gen = ++asrBootGenRef.current;
      void (async () => {
        voiceInputOnRef.current = false;
        setVoiceInputOn(false);
        pendingUtteranceRef.current = null;
        lastAutoSentRef.current = "";
        if (asrBootGenRef.current !== gen) return;
        asrRef.current?.setAcceptingMic(false);
        asrRef.current?.close();
        asrRef.current = null;
        setAsrReady(false);
        try {
          await micRef.current?.stop();
        } catch {
          /* ignore */
        }
        if (asrBootGenRef.current !== gen) return;
        micRef.current = null;
        setMicLevel(0);
        setMicDeviceLabel("");
        releaseSharedVoiceSocket();
      })();
      return;
    }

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
            setTimeout(() => {
              if (!cancelled && asrBootGenRef.current === bootGen && !stayClosed) void bootAsr();
            }, 500);
          },
        });
        if (cancelled || asrBootGenRef.current !== bootGen) {
          session.close();
          return;
        }
        asrRef.current = session;
        // 开房后只预连识别；默认关麦，等用户点「开麦」
        session.setAcceptingMic(false);
        voiceInputOnRef.current = false;
        setVoiceInputOn(false);
        setAsrReady(true);
        setError((prev) => (prev && /语音|识别|麦克风/.test(prev) ? null : prev));
      } catch (err) {
        if (cancelled || asrBootGenRef.current !== bootGen) return;
        setAsrReady(false);
        asrRef.current = null;
        setError(err instanceof Error ? err.message : "语音服务预连接失败");
        setTimeout(() => {
          if (!cancelled && asrBootGenRef.current === bootGen && !stayClosed) void bootAsr();
        }, 2_000);
      }
    };

    void bootAsr();
    // 已永久授权则静默对齐系统麦；未授权不在开房时强弹窗，留给「开麦」一次申请
    void primeMicrophoneAccess().then(async (state) => {
      if (cancelled) return;
      if (state === "denied") {
        setError("麦克风已被拒绝，请在地址栏锁头允许后重试开麦");
        return;
      }
      // 开房就把设备拉起来。权限查询不到也直接要麦，不拖到第一次开麦
      if (micRef.current?.capturing) return;
      const mic = new PcmMicStreamer();
      try {
        await mic.start(null, (level01) => onWarmLevel(level01), (label) => setMicDeviceLabel(label));
        if (cancelled) {
          await mic.stop();
          return;
        }
        micRef.current = mic;
      } catch {
        /* 浏览器拒绝无手势弹窗时，开麦再要一次 */
      }
    });
    return () => {
      cancelled = true;
      asrBootGenRef.current += 1;
      asrRef.current?.close();
      asrRef.current = null;
      void micRef.current?.stop();
      micRef.current = null;
      releaseSharedVoiceSocket();
    };
  }, [props.session.accessToken, voiceSupported, stayClosed]);

  async function loadHistory() {
    const data = await api<{
      stay_id: string | null;
      items: Array<{ id: string; role: "guest" | "ai"; body: string }>;
    }>("/v1/ai/guest-history", {
      token: props.session.accessToken,
      query: {
        room_id: props.session.roomId ?? undefined,
        stay_id: props.session.stayId ?? undefined,
      },
    });
    const items = data.items ?? [];
    if (!items.length) {
      setTurns([
        {
          id: "welcome",
          role: "ai",
          body: welcomeFor(aiKind, isGuest),
        },
      ]);
      return;
    }
    setTurns(
      items.map((item) => ({
        id: item.id,
        role: item.role,
        body: item.body,
      })),
    );
  }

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
    loadHistory().catch(() => undefined);
    loadTasks().catch(() => undefined);
    const timer = setInterval(() => {
      loadTasks().catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId, props.session.roomId, props.session.stayId]);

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

  /** 仅关麦，不断开已预连的识别通道（开房后默认关麦） */
  async function resetMicOff() {
    voiceInputOnRef.current = false;
    setVoiceInputOn(false);
    pendingUtteranceRef.current = null;
    lastAutoSentRef.current = "";
    asrRef.current?.setAcceptingMic(false);
    micRef.current?.endForward();
    setMicLevel(0);
  }

  useEffect(() => {
    if (aiKind !== "room") return;
    if (stayClosed) {
      setTurns([
        {
          id: "welcome",
          role: "ai",
          body: "本房尚未开放住次，智能服务暂未接通。请前台或经理开放后再使用。",
        },
      ]);
      setText("");
      return;
    }
    // 开房：拉已落盘的对客历史（刷新不丢）；语音预连在上方 effect；默认关麦
    void loadHistory().catch(() => undefined);
    void resetMicOff();
  }, [aiKind, stayClosed]);

  function interruptAi(reason: "barge" | "cancel" = "barge") {
    const turnId = activeTurnIdRef.current;
    turnAbortRef.current?.abort();
    turnAbortRef.current = null;
    try {
      speakerRef.current?.abort();
    } catch {
      /* ignore */
    }
    speakerRef.current = null;
    aiSpeakingRef.current = false;
    setSpeaking(false);
    if (reason === "barge" && turnId) {
      setTurns((rows) =>
        rows.map((row) =>
          row.id === turnId && !row.body.includes("已打断")
            ? { ...row, body: `${row.body.replace(/…$/, "").trim() || "好的"}（已打断）` }
            : row,
        ),
      );
    }
  }

  async function sendText(contentRaw: string) {
    const content = contentRaw.trim();
    if (!content || stayClosed) return;
    if (busyRef.current) {
      // 用户又开口：打断当前 AI 播报/模型流，再处理新一句
      interruptAi("barge");
      busyRef.current = false;
      setBusy(false);
    }
    setBusy(true);
    busyRef.current = true;
    setError(null);
    const thinkingId = `t-${Date.now()}`;
    activeTurnIdRef.current = thinkingId;
    setTurns((rows) => [
      ...rows,
      { id: `g-${Date.now()}`, role: "guest", body: content },
      { id: thinkingId, role: "ai", body: "稍等，正在安排…" },
    ]);
    setText("");
    const abort = new AbortController();
    turnAbortRef.current = abort;
    let speaker: Awaited<ReturnType<typeof createStreamingSpeaker>> | null = null;
    // 开麦时保持收听以便 barge-in；仅抬高打断门槛，避免音箱回灌误触
    if (voiceEnabled) {
      try {
        speaker = await createStreamingSpeaker({ token: props.session.accessToken });
        speakerRef.current = speaker;
        aiSpeakingRef.current = true;
        setSpeaking(true);
      } catch {
        speaker = null;
        speakerRef.current = null;
      }
    }
    try {
      const res = await apiTurnStream({
        token: props.session.accessToken,
        signal: abort.signal,
        body: {
          hotel_id: props.session.hotelId,
          branch_id: props.session.branchId,
          room_id: props.session.roomId,
          text: content,
          client_message_id: thinkingId,
        },
        onDelta: (replyText) => {
          if (abort.signal.aborted) return;
          setTurns((rows) =>
            rows.map((row) => (row.id === thinkingId ? { ...row, body: replyText } : row)),
          );
          speaker?.pushCumulativeText(replyText);
        },
      });
      if (abort.signal.aborted) return;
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
          if (abort.signal.aborted) return;
          await speakTextStream({ token: props.session.accessToken, text: reply });
        });
      } else if (voiceEnabled && !abort.signal.aborted) {
        await speakTextStream({ token: props.session.accessToken, text: reply }).catch(() => undefined);
      }
      void loadTasks().catch(() => undefined);
    } catch (err) {
      if (abort.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        // 打断：保留已展示内容
      } else {
        speaker?.abort();
        setTurns((rows) => rows.filter((row) => row.id !== thinkingId));
        setError(err instanceof Error ? err.message : "发送失败");
      }
    } finally {
      if (turnAbortRef.current === abort) turnAbortRef.current = null;
      if (speakerRef.current === speaker) speakerRef.current = null;
      aiSpeakingRef.current = false;
      setSpeaking(false);
      setBusy(false);
      busyRef.current = false;
      activeTurnIdRef.current = null;
      bargeHoldRef.current = 0;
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
    // 尾包单字/纯标点不自动发送，避免打断正在播的回复
    const compact = content.replace(/\s+/g, "");
    if (compact.length <= 1 || /^[\p{P}\p{S}]+$/u.test(compact)) return;
    if (content === lastAutoSentRef.current) return;
    if (busyRef.current && aiSpeakingRef.current) {
      // 真正有内容的下一句才 barge-in；短尾音已在上面滤掉
      interruptAi("barge");
    } else if (busyRef.current) {
      pendingUtteranceRef.current = content;
      return;
    }
    lastAutoSentRef.current = content;
    setText("");
    await sendText(content);
    lastAutoSentRef.current = "";
  }

  async function send() {
    await sendText(text);
  }

  async function startMicOnly() {
    if (stayClosed || !voiceSupported || voiceInputOnRef.current) return;
    setError(null);
    lastAutoSentRef.current = "";
    pendingUtteranceRef.current = null;

    const asr = asrRef.current;
    if (!asr || !asrReady) {
      setError("语音服务还在接通，请稍后再开麦");
      return;
    }

    // 设备在开房时已打开。这里只开始发送：先把约 3 秒缓存补上，再接实时流
    setVoiceInputOn(true);
    voiceInputOnRef.current = true;
    setMicLevel(0);
    asr.setAcceptingMic(true);

    let mic = micRef.current;
    heardEnergyRef.current = false;
    const hearWatch = setTimeout(() => {
      if (voiceInputOnRef.current && !heardEnergyRef.current) {
        const name = micRef.current?.deviceLabel || "未知设备";
        setError(
          `当前跟到的是「${name}」，但几乎无声。请对照系统「声音 → 输入」是否同一只麦，并确认地址栏已允许麦克风`,
        );
      }
    }, 2500);
    try {
      if (!mic?.capturing) {
        mic = new PcmMicStreamer();
        micRef.current = mic;
        await mic.start(null, (level01) => onWarmLevel(level01), (label) => setMicDeviceLabel(label));
      }
      const buffered = mic.beginForward();
      for (const frame of buffered) asr.pushPcm(frame);
      mic.releaseForward((frame) => asrRef.current?.pushPcm(frame));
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
    micRef.current?.endForward();
    setMicLevel(0);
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
          <View style={[styles.avatar, stayClosed ? styles.avatarClosed : null]}>
            <Text style={styles.avatarText}>{avatarLetter(props.session.displayName)}</Text>
          </View>
          <View>
            <Text style={styles.title}>{props.session.displayName}</Text>
            <Text style={styles.sub}>
              {stayClosed ? "客房 AI · 未开放（模型未接通）" : subtitleFor(aiKind, isGuest)}
            </Text>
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
            {speaking
              ? "正在说…"
              : voiceInputOn
                ? "正在听…"
                : asrReady
                  ? "语音已接通·麦关"
                  : voiceSupported
                    ? "语音接通中…"
                    : "AI 形象"}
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

      {stayClosed ? (
        <View style={styles.closedBanner}>
          <Text style={styles.closedBannerText}>
            未开放住次：大模型与语音服务未接通。请前台 / 经理在客房 AI 会话中下达开放。
          </Text>
        </View>
      ) : null}
      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          editable={!stayClosed}
          placeholder={
            stayClosed
              ? "未开放，暂不可输入"
              : voiceInputOn
                ? "正在听…说完会自动发送"
                : "直接说需求，例如：送两瓶水"
          }
          multiline
        />
        <View style={styles.actions}>
          <Pressable
            style={styles.toggle}
            disabled={stayClosed}
            onPress={() => setVoiceEnabled((v) => !v)}
          >
            <Text style={styles.toggleText}>{voiceEnabled ? "播报开" : "播报关"}</Text>
          </Pressable>
          {voiceSupported ? (
            <Pressable
              style={[styles.micBtn, voiceInputOn ? styles.micBtnOn : null]}
              disabled={stayClosed || (!voiceInputOn && !asrReady)}
              onPress={() => void toggleVoiceInput()}
            >
              <Text style={voiceInputOn ? styles.micBtnOnText : styles.ghostText}>
                {!asrReady && !voiceInputOn
                  ? "接通中…"
                  : voiceInputOn
                    ? "关麦"
                    : "开麦"}
              </Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.send} disabled={busy || !text.trim()} onPress={() => void send()}>
            <Text style={styles.sendText}>发送</Text>
          </Pressable>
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
          <Text style={styles.listenHint}>开房后语音服务已接通，点「开麦」即可说话</Text>
        ) : voiceSupported ? (
          <Text style={styles.listenHint}>正在接通语音服务…</Text>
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
  avatarClosed: { backgroundColor: "#9aa3ad", opacity: 0.75 },
  avatarMini: { width: 28, height: 28 },
  avatarText: { color: "white", fontWeight: "700" },
  title: { color: "white", fontWeight: "700", fontSize: 16 },
  sub: { color: "#c8c8c8", fontSize: 12 },
  logout: { color: "#9ad0a8" },
  closedBanner: {
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#f3f4f6",
    borderWidth: 1,
    borderColor: "#d8dee6",
  },
  closedBannerText: { color: "#5c6b7a", fontSize: 13, lineHeight: 18 },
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
  micBtn: {
    minWidth: 72,
    alignItems: "center",
    backgroundColor: "#eef2f6",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  micBtnOn: {
    backgroundColor: "#d9ebe0",
    borderWidth: 1,
    borderColor: "#7bb892",
  },
  micBtnOnText: { color: "#0f7b4a", fontWeight: "700" },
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
