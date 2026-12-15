import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiTurnStream } from "./api";
import type { Session } from "./session";
import {
  createStreamingSpeaker,
  PcmMicStreamer,
  preconnectVoice,
  primeMicrophoneAccess,
  releaseSharedVoiceSocket,
  speakTextStream,
  streamAsr,
} from "./voice";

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
  session: Session;
  onLogout: () => void;
  /** room | front_desk；播报 AI 不走本页 */
  aiKind?: string;
  /** 客房 AI：是否已开放住次；未开放时不连大模型 */
  stayOpen?: boolean | null;
}) {
  const isGuest = props.session.role === "guest";
  const aiKind = props.aiKind ?? "room";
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
  const [listening, setListening] = useState(false);
  const [micLabel, setMicLabel] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noticeIndex, setNoticeIndex] = useState(0);
  const staffCursorRef = useRef<string | null>(null);
  const seenStaffRef = useRef(new Set<string>());
  const micRef = useRef<PcmMicStreamer | null>(null);
  const asrRef = useRef<Awaited<ReturnType<typeof streamAsr>> | null>(null);
  const draftRef = useRef("");
  const prevStayOpenRef = useRef(props.stayOpen);
  const listeningRef = useRef(false);
  const speakerRef = useRef<Awaited<ReturnType<typeof createStreamingSpeaker>> | null>(null);
  const turnAbortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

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

  async function loadStaffReplies() {
    const data = await api<{
      items: Array<{ message_id: string; paraphrase: string }>;
      anchor_message_id?: string | null;
    }>("/v1/ai/staff-replies", {
      token: props.session.accessToken,
      query: { after_message_id: staffCursorRef.current ?? undefined },
    });
    if (!staffCursorRef.current && data.anchor_message_id) {
      staffCursorRef.current = data.anchor_message_id;
      return;
    }
    const items = (data.items ?? []).filter((item) => !seenStaffRef.current.has(item.message_id));
    if (!items.length) return;
    for (const item of items) seenStaffRef.current.add(item.message_id);
    staffCursorRef.current = items[items.length - 1]!.message_id;
    setTurns((rows) => [
      ...rows,
      ...items.map((item) => ({
        id: `staff-${item.message_id}`,
        role: "ai" as const,
        body: item.paraphrase,
      })),
    ]);
    if (voiceEnabled) {
      for (const item of items) {
        void speakTextStream({ token: props.session.accessToken, text: item.paraphrase }).catch(
          () => undefined,
        );
      }
    }
  }

  /** 退房强制停听写；开房默认语音输入关闭 */
  async function resetVoiceInputOff() {
    listeningRef.current = false;
    setListening(false);
    setMicLabel(null);
    draftRef.current = "";
    micRef.current?.endForward();
  }

  useEffect(() => {
    if (aiKind === "room") {
      const prev = prevStayOpenRef.current;
      prevStayOpenRef.current = props.stayOpen;
      const checkedOut = props.stayOpen === false && prev !== false;
      const openedFresh = props.stayOpen === true && prev === false;
      if (checkedOut || openedFresh || stayClosed) {
        void resetVoiceInputOff();
      }
    }
    if (stayClosed) {
      asrRef.current?.abort();
      asrRef.current = null;
      void micRef.current?.stop();
      micRef.current = null;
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
    // 开房：接通火山识别会话并静音保活。开麦按钮不再 asr.start。
    let cancelled = false;
    void api("/v1/ai/voice/profile", { token: props.session.accessToken }).catch(() => undefined);
    void preconnectVoice(props.session.accessToken);
    void streamAsr({
      token: props.session.accessToken,
      onPartial: (partial) => {
        if (!listeningRef.current) return;
        draftRef.current = partial;
        setText(partial);
      },
    })
      .then((asr) => {
        if (cancelled) {
          asr.abort();
          return;
        }
        asrRef.current = asr;
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "语音识别预连接失败");
      });
    void primeMicrophoneAccess().then(async (state) => {
      if (cancelled) return;
      if (state === "denied") {
        setError("麦克风已被拒绝，请在地址栏锁头允许后重试开麦");
        return;
      }
      // 开房就把设备拉起来。权限查询不到（unknown/prompt）也直接要麦，不拖到第一次开麦
      if (micRef.current?.capturing) return;
      const mic = new PcmMicStreamer();
      try {
        await mic.start();
        if (cancelled) {
          await mic.stop();
          return;
        }
        micRef.current = mic;
      } catch {
        /* 浏览器拒绝无手势弹窗时，开麦再要一次 */
      }
    });
    loadHistory().catch(() => undefined);
    loadTasks().catch(() => undefined);
    loadStaffReplies().catch(() => undefined);
    const timer = window.setInterval(() => {
      loadTasks().catch(() => undefined);
      loadStaffReplies().catch(() => undefined);
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      asrRef.current?.abort();
      asrRef.current = null;
      void micRef.current?.stop();
      micRef.current = null;
    };
  }, [
    props.session.accessToken,
    props.session.hotelId,
    props.session.branchId,
    props.session.roomId,
    props.session.stayId,
    props.stayOpen,
    aiKind,
    stayClosed,
  ]);

  useEffect(() => {
    return () => {
      void micRef.current?.stop();
      asrRef.current?.abort();
      releaseSharedVoiceSocket();
    };
  }, []);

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
    const timer = window.setInterval(() => {
      setNoticeIndex((current) => (current + 1) % notices.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [notices.length]);

  function interruptAi() {
    turnAbortRef.current?.abort();
    turnAbortRef.current = null;
    try {
      speakerRef.current?.abort();
    } catch {
      /* ignore */
    }
    speakerRef.current = null;
    setSpeaking(false);
  }

  async function sendText(contentRaw: string) {
    const content = contentRaw.trim();
    if (!content || stayClosed) return;
    if (busyRef.current) {
      interruptAi();
      busyRef.current = false;
      setBusy(false);
    }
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
    draftRef.current = "";

    const abort = new AbortController();
    turnAbortRef.current = abort;
    let speaker: Awaited<ReturnType<typeof createStreamingSpeaker>> | null = null;
    if (voiceEnabled) {
      try {
        speaker = await createStreamingSpeaker({ token: props.session.accessToken });
        speakerRef.current = speaker;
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
        setTurns((rows) =>
          rows.map((row) =>
            row.id === thinkingId && !row.body.includes("已打断")
              ? { ...row, body: `${row.body.replace(/…$/, "").trim() || "好的"}（已打断）` }
              : row,
          ),
        );
      } else {
        speaker?.abort();
        setTurns((rows) => rows.filter((row) => row.id !== thinkingId));
        setError(err instanceof Error ? err.message : "发送失败");
      }
    } finally {
      if (turnAbortRef.current === abort) turnAbortRef.current = null;
      if (speakerRef.current === speaker) speakerRef.current = null;
      setSpeaking(false);
      setBusy(false);
      busyRef.current = false;
    }
  }

  async function send() {
    await sendText(text);
  }

  async function startVoiceInput() {
    if (stayClosed || busy || listeningRef.current) return;
    setError(null);
    const asr = asrRef.current;
    if (!asr) {
      setError("语音服务还在接通，请稍后再开麦");
      return;
    }
    let mic = micRef.current;
    try {
      if (!mic?.capturing) {
        mic = new PcmMicStreamer();
        micRef.current = mic;
        await mic.start();
      }
      asr.noteMic(true);
      const buffered = mic.beginForward();
      for (const frame of buffered) asr.pushPcm(frame);
      mic.releaseForward((frame) => asr.pushPcm(frame));
      listeningRef.current = true;
      setMicLabel(mic.activeLabel || null);
      setListening(true);
    } catch (err) {
      listeningRef.current = false;
      setListening(false);
      setMicLabel(null);
      asr.noteMic(false);
      setError(err instanceof Error ? err.message : "无法开启麦克风");
      await micRef.current?.stop();
      micRef.current = null;
    }
  }

  async function stopVoiceInput(andSend: boolean) {
    if (!listeningRef.current && !listening) return;
    listeningRef.current = false;
    setListening(false);
    setMicLabel(null);
    try {
      micRef.current?.endForward();
      asrRef.current?.noteMic(false);
      const content = draftRef.current.trim();
      draftRef.current = content;
      setText(andSend ? "" : content);
      if (andSend && content) {
        await sendText(content);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "语音识别失败");
    }
  }

  const currentNotice = notices[noticeIndex] ?? notices[0];

  return (
    <div className={`guest-ai-shell${stayClosed ? " stay-closed" : ""}`} data-channel="web">
      <header className="guest-ai-head">
        <div className="guest-ai-identity">
          <span className={`guest-ai-avatar${stayClosed ? " closed" : ""}`}>
            {avatarLetter(props.session.displayName)}
          </span>
          <div>
            <strong>{props.session.displayName}</strong>
            <div className="muted">
              {stayClosed ? "客房 AI · 未开放（模型未接通）" : subtitleFor(aiKind, isGuest)}
            </div>
          </div>
        </div>
        <div className="guest-ai-head-actions">
          <label className="guest-ai-voice-toggle">
            <input
              type="checkbox"
              checked={voiceEnabled}
              onChange={(event) => setVoiceEnabled(event.target.checked)}
            />
            语音播报
          </label>
          <button type="button" className="linkish" onClick={props.onLogout}>
            退出
          </button>
        </div>
      </header>

      <div className="guest-ai-stage">
        <div className="guest-ai-messages">
          {turns.map((turn) => (
            <div key={turn.id} className={`guest-ai-row ${turn.role === "guest" ? "mine" : ""}`}>
              {turn.role === "ai" ? <span className="guest-ai-avatar mini">{avatarLetter(props.session.displayName)}</span> : null}
              <div className={`guest-ai-bubble ${turn.role}`}>{turn.body}</div>
            </div>
          ))}
          {error ? <p className="error">{error}</p> : null}
        </div>
        <aside className={`guest-ai-figure ${speaking ? "speaking" : ""} ${listening ? "listening" : ""}`} aria-hidden="true">
          <div className="guest-ai-figure-card">
            <span>{avatarLetter(props.session.displayName)}</span>
            <em>
              {listening
                ? micLabel
                  ? `正在听 · ${micLabel}`
                  : "正在听…"
                : speaking
                  ? "正在说…"
                  : stayClosed
                    ? "未开放"
                    : "语音可开麦"}
            </em>
          </div>
        </aside>
      </div>

      {currentNotice ? (
        <div className={`guest-ai-ticker ${currentNotice.kind}`} role="status">
          <span className="guest-ai-ticker-label">{currentNotice.kind === "service" ? "本房服务" : "酒店公告"}</span>
          <span className="guest-ai-ticker-text">{currentNotice.text}</span>
          {notices.length > 1 ? (
            <span className="guest-ai-ticker-count">
              {noticeIndex + 1}/{notices.length}
            </span>
          ) : null}
        </div>
      ) : null}

      {stayClosed ? (
        <div className="guest-ai-closed-banner" role="status">
          未开放住次：大模型与语音服务未接通。请前台 / 经理在客房 AI 会话中下达开放。
        </div>
      ) : (
        <form
          className="guest-ai-composer"
          onSubmit={(event) => {
            event.preventDefault();
            if (listening) void stopVoiceInput(true);
            else void send();
          }}
        >
          <textarea
            value={text}
            onChange={(event) => {
              draftRef.current = event.target.value;
              setText(event.target.value);
            }}
            rows={2}
            placeholder={listening ? "正在听您说…说完点发送" : "直接说需求，例如：送两瓶水"}
          />
          <div className="guest-ai-composer-actions">
            <button
              type="button"
              className={`ghost mic-toggle${listening ? " mic-on" : ""}`}
              disabled={busy && !listening}
              title="开房后语音服务已可接；此按钮只开/关麦克风"
              onClick={() => {
                if (listening) void stopVoiceInput(false);
                else {
                  draftRef.current = "";
                  void startVoiceInput();
                }
              }}
            >
              {listening ? "关麦" : "开麦"}
            </button>
            <button type="submit" className="primary" disabled={!text.trim() && !listening}>
              发送
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
