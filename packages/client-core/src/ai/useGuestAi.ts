import { useEffect, useMemo, useRef, useState } from "react";
import { ApiClientError, isUnreachableError } from "@hotel/api-client";
import { errorMessage, isAbortError, useApi, useHotelClient } from "../client";
import {
  detectSpokenLocale,
  getLocale,
  isLatinLocale,
  isLatinSpeech,
  setLocale,
  t,
  useLocale,
  type LocaleCode,
} from "../i18n";
import { useAccountRealtime } from "../realtime";
import type { Session } from "../session";
import {
  canUseBrowserVoice,
  createStreamingSpeaker,
  PcmMicStreamer,
  prepareAsrSession,
  primeMicrophoneAccess,
  releaseSharedVoiceSocket,
  speakTextStream,
  type PreparedAsrSession,
} from "../voice";
import { DuplexGate, DUPLEX_HANDOVER_MS, mergeUtterance } from "../voice/duplexGate";
import { getNativeVoice } from "../voice/native";
import { UnsentVoice } from "../voice/unsentVoice";
import {
  avatarLetter,
  buildNotices,
  CLOSED_STAY_BANNER,
  CLOSED_STAY_SUBTITLE,
  CLOSED_STAY_WELCOME,
  isTrivialUtterance,
  markInterrupted,
  MIC_METER_HINT,
  replyFromDone,
  subtitleFor,
  welcomeFor,
  type ChatTurn,
  type GuestTaskItem,
  type TurnDonePayload,
} from "./copy";

export type UseGuestAiOptions = {
  session: Session;
  /** room | front_desk；播报 AI 不走本页 */
  aiKind?: string | undefined;
  /** 客房 AI：是否已开放住次；未明确开放也视为关闭，避免未开放却能开麦 */
  stayOpen?: boolean | null | undefined;
};

type SpeakerHandle = Awaited<ReturnType<typeof createStreamingSpeaker>>;

/** 错误提示的来源：麦克风设备/权限、语音通道、断网；用于按来源自动清除，不看文案 */
type ErrorKind = "mic" | "voice" | "network" | "other";

/** 听到的字就是正在播的那句，不当成客人开口。 */
function isPlaybackEcho(heard: string, spoken: string): boolean {
  // i18n-ignore 标点集合是比对逻辑
  const a = heard.replace(/[\s，。！？、,.!?]/g, "");
  // i18n-ignore
  const b = spoken.replace(/[\s，。！？、,.!?]/g, "");
  if (a.length < 4 || b.length < 4) return false;
  if (b.includes(a)) return true;
  return a.length >= 6 && b.startsWith(a.slice(0, 6));
}

type StaffReplyResponse = {
  items?: Array<{
    message_id: string;
    guest_message_id?: string;
    body?: string;
    created_at?: string;
    paraphrase?: string;
  }>;
  anchor_message_id?: string | null;
};

const TASK_POLL_MS = 5000;
const NOTICE_ROTATE_MS = 4000;
/** 开麦后多久仍无声则提示麦克风问题 */
const HEAR_WATCH_MS = 2500;
/** 客房 AI 开麦后，连续没有说话、也没有识别出字，就自动关麦。服务端没读到时用这个默认值。 */
const DEFAULT_MIC_IDLE_CLOSE_SEC = 5;
const MIC_IDLE_SETTING_POLL_MS = 15_000;
/** 关麦后仍等这一轮识别出字。网络慢时结果会晚到，到点还没有就用已看到的字发送。 */
const CLOSE_FLUSH_MS = 4000;

/**
 * 对客 AI 页全部逻辑：历史/任务/员工转述轮询、公告轮播、
 * 流式对话回合、持续 VAD 语音（预连 ASR、自动发送、barge-in 打断、播报）。
 * UI 只读返回值、调动作。
 */
export function useGuestAi(opts: UseGuestAiOptions) {
  const { session } = opts;
  const api = useApi();
  const { http, connection } = useHotelClient();
  const locale = useLocale();
  const isGuest = session.role === "guest";
  const aiKind = opts.aiKind ?? "room";
  const stayClosed = aiKind === "room" && opts.stayOpen !== true;

  const [text, setText] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>(() => [
    {
      id: "welcome",
      role: "ai",
      body: stayClosed ? t(CLOSED_STAY_WELCOME) : welcomeFor(aiKind, isGuest),
      createdAt: new Date().toISOString(),
    },
  ]);
  const [tasks, setTasks] = useState<GuestTaskItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [voiceInputOn, setVoiceInputOn] = useState(false);
  const [asrReady, setAsrReady] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [micDeviceLabel, setMicDeviceLabel] = useState("");
  const [micLevel, setMicLevel] = useState(0);
  const [error, setErrorText] = useState<string | null>(null);
  const [noticeIndex, setNoticeIndex] = useState(0);
  const errorKindRef = useRef<ErrorKind | null>(null);

  function setError(message: string | null, kind: ErrorKind = "other") {
    errorKindRef.current = message ? kind : null;
    setErrorText(message);
  }

  /** 语音通道在后台反复重连，它的提示不能盖掉客人刚操作得到的结果 */
  function setVoiceError(message: string) {
    if (errorKindRef.current === "network" || errorKindRef.current === "other") return;
    setError(message, "voice");
  }

  /** 只清掉指定来源的错误，其他错误保留 */
  function clearErrorOf(...kinds: ErrorKind[]) {
    const kind = errorKindRef.current;
    if (!kind || !kinds.includes(kind)) return;
    errorKindRef.current = null;
    setErrorText(null);
  }

  const micRef = useRef<PcmMicStreamer | null>(null);
  const asrRef = useRef<PreparedAsrSession | null>(null);
  const voiceInputOnRef = useRef(false);
  const hearWatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micIdleCloseMsRef = useRef(DEFAULT_MIC_IDLE_CLOSE_SEC * 1000);
  const heardEnergyRef = useRef(false);
  const micLevelAtRef = useRef(0);
  const busyRef = useRef(false);
  /** 只在流式回合进行中挡住历史覆盖；播报未结束时另一登录端仍要能刷出新消息 */
  const streamingRef = useRef(false);
  const lastAutoSentRef = useRef("");
  const asrBootGenRef = useRef(0);
  const speakerRef = useRef<SpeakerHandle | null>(null);
  const turnAbortRef = useRef<AbortController | null>(null);
  const aiSpeakingRef = useRef(false);
  /** 正在播的原文，用来分辨回声和客人新说的话 */
  const speakingTextRef = useRef("");
  const activeTurnIdRef = useRef<string | null>(null);
  const gateRef = useRef<DuplexGate | null>(null);
  const playbackAbortRef = useRef<AbortController | null>(null);
  /** 还没发给大模型的字。唯一一份。 */
  const unsentRef = useRef(new UnsentVoice());
  /** 识别过程中已经露出来的字。关麦时状态可能还没刷到，发送以这份为准。 */
  const recognizedPartialRef = useRef("");
  const closeFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 关麦时已经送出的字。晚到的同一句不要再发一遍。 */
  const closeFlushSentRef = useRef("");
  const voiceEnabledRef = useRef(true);
  const tokenRef = useRef(session.accessToken);
  const turnsRef = useRef<ChatTurn[]>(turns);
  const seenStaffRef = useRef(new Set<string>());
  const staffSpeakChainRef = useRef<Promise<void>>(Promise.resolve());
  /** 最近一句识别引擎给出的语种，发给对话前用来切界面 */
  const asrLanguageRef = useRef("");
  /** 刚说出口的回复。界面语言还没跟上时，历史刷新不能把它换成另一种语言 */
  const deliveredReplyRef = useRef<{ body: string; locale: LocaleCode } | null>(null);
  /** 语音回调（长生命周期 effect 内调用）始终拿到最新闭包 */
  const fnsRef = useRef<{
    autoSendUtterance: (utterance: string) => Promise<void>;
    onWarmLevel: (level01: number) => void;
    onGateFrame: (pcm: Int16Array) => void;
  } | null>(null);
  const playbackCtlRef = useRef<{
    start: () => AbortController;
    stop: (ac: AbortController) => void;
  }>({
    start: () => new AbortController(),
    stop: () => undefined,
  });

  const voiceSupported = canUseBrowserVoice();

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);
  useEffect(() => {
    tokenRef.current = session.accessToken;
  }, [session.accessToken]);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  // ---------- 语音：预连 ASR + 常开麦克风预热 ----------

  function gate(): DuplexGate {
    if (!gateRef.current) gateRef.current = new DuplexGate();
    return gateRef.current;
  }

  /** 清掉还没发给大模型的字。开麦、发送前都走这里。 */
  function dropUnsentText() {
    unsentRef.current.clear();
    recognizedPartialRef.current = "";
    gate().discardStash();
    gate().noteSubmitted(Date.now());
  }

  function clearMicIdleTimer() {
    if (micIdleTimerRef.current) {
      clearTimeout(micIdleTimerRef.current);
      micIdleTimerRef.current = null;
    }
  }

  function clearCloseFlushTimer() {
    if (closeFlushTimerRef.current) {
      clearTimeout(closeFlushTimerRef.current);
      closeFlushTimerRef.current = null;
    }
  }

  /** 识别到的客人原话，一律走对话发送。关麦收尾和说完自动发送共用。 */
  function sendRecognizedVoice(contentRaw: string) {
    const content = contentRaw.trim();
    if (!content || isTrivialUtterance(content)) return;
    if (content === lastAutoSentRef.current) return;
    lastAutoSentRef.current = content;
    followGuestLanguage(content, asrLanguageRef.current);
    void sendText(content).finally(() => {
      if (lastAutoSentRef.current === content) lastAutoSentRef.current = "";
    });
  }

  function alreadyFlushedOnClose(content: string) {
    const already = closeFlushSentRef.current;
    if (!already) return false;
    return content === already || content.startsWith(already) || already.startsWith(content);
  }

  /** 关麦后若最终结果一直不来，把已经露出来的字发出去，并清空，避免堆到下一轮。 */
  function finishCloseFlush() {
    clearCloseFlushTimer();
    const leftover = mergeUtterance(unsentRef.current.take(), recognizedPartialRef.current);
    recognizedPartialRef.current = "";
    if (leftover && !alreadyFlushedOnClose(leftover)) {
      sendRecognizedVoice(leftover);
      closeFlushSentRef.current = leftover;
    } else {
      dropUnsentText();
    }
    setText("");
  }

  function clearHearWatch() {
    if (hearWatchTimerRef.current) {
      clearTimeout(hearWatchTimerRef.current);
      hearWatchTimerRef.current = null;
    }
  }

  /** 页面按钮和回调共用这一份。禁止只改 state 或只改 ref。 */
  function markGuestMicOpen(on: boolean) {
    voiceInputOnRef.current = on;
    setVoiceInputOn(on);
  }

  /** 开麦后把采集帧接到当前识别会话。关麦意图下不转发。 */
  function bindGuestMicForward() {
    const mic = micRef.current;
    if (!mic?.capturing || !voiceInputOnRef.current) return;
    const buffered = mic.beginForward();
    for (const frame of buffered) {
      if (!voiceInputOnRef.current) break;
      asrRef.current?.pushPcm(frame);
    }
    mic.releaseForward((frame) => {
      if (!voiceInputOnRef.current) return;
      asrRef.current?.pushPcm(frame);
    });
  }

  /**
   * 按开麦意图对齐识别是否收 PCM、麦是否转发。
   * 开麦、关麦、识别重连成功都走这里，避免页面开着、系统却闭麦不传音频。
   */
  function syncGuestMicPipeline() {
    if (!voiceInputOnRef.current) {
      asrRef.current?.setAcceptingMic(false);
      micRef.current?.endForward();
      return;
    }
    const asr = asrRef.current;
    if (!asr) return;
    if (!asr.isAcceptingMic()) asr.setAcceptingMic(true);
    bindGuestMicForward();
  }

  /**
   * 关麦：页面、识别收流、麦转发一起关。不断开预连，不停开房时的麦预热。
   * sendPending 为真时，已识别的字先走统一发送；退房或开房复位则只清空。
   */
  function closeGuestMic(sendPending = true) {
    const queued = unsentRef.current.take();
    const partial = recognizedPartialRef.current.trim();
    markGuestMicOpen(false);
    clearMicIdleTimer();
    clearHearWatch();
    lastAutoSentRef.current = "";
    closeFlushSentRef.current = "";
    syncGuestMicPipeline();
    setMicLevel(0);
    if (!sendPending) {
      clearCloseFlushTimer();
      dropUnsentText();
      setText("");
      return;
    }
    // 已经成句、正在等 1.8 秒挂起的，关麦时立刻发出去
    if (queued && !isTrivialUtterance(queued)) {
      sendRecognizedVoice(queued);
      closeFlushSentRef.current = queued;
    }
    recognizedPartialRef.current = partial;
    setText("");
    // 识别结果可能还在路上：等最终出字再发；一直不来就用已露出的字收尾
    clearCloseFlushTimer();
    closeFlushTimerRef.current = setTimeout(() => {
      closeFlushTimerRef.current = null;
      finishCloseFlush();
    }, CLOSE_FLUSH_MS);
  }

  /** 客人这句话是哪种语言，页面就换成哪种，并记到账号上 */
  function followGuestLanguage(text: string, asrLang?: string) {
    let next = detectSpokenLocale(text, asrLang);
    // 中文界面上听到英文，即使常用词不明显，也切回英语
    if (!next && isLatinSpeech(text) && !isLatinLocale(getLocale())) next = "en";
    if (next && next !== getLocale()) setLocale(next);
    return next;
  }

  /** 句末先挂起。挂起期间又有后续，并进同一句，到点才发给对话。 */
  function scheduleHandover(piece: string) {
    if (!voiceInputOnRef.current) return;
    unsentRef.current.append(piece, DUPLEX_HANDOVER_MS, (ready) => {
      gate().noteSubmitted(Date.now());
      if (!ready || !voiceInputOnRef.current || isTrivialUtterance(ready)) return;
      sendRecognizedVoice(ready);
    });
  }

  function onWarmLevel(level01: number) {
    if (!voiceInputOnRef.current) return;
    // 音量条不必跟每个采音回调刷新。形象改成循环动画后，高频重绘会拖住麦和关麦按钮。
    const now = Date.now();
    if (now - micLevelAtRef.current >= 80) {
      micLevelAtRef.current = now;
      setMicLevel(level01);
    }
    if (!heardEnergyRef.current && level01 >= 0.02) {
      heardEnergyRef.current = true;
      // 已有声音：之前的「几乎无声 / 麦克风未授权」类提示作废
      clearErrorOf("mic");
    }
  }

  function onGateFrame(pcm: Int16Array) {
    if (!voiceInputOnRef.current) return;
    if (gate().pushFrame(pcm, Date.now()) !== "barge") return;
    gate().discardStash();
    interruptAi("barge");
  }

  /** 扬声器真正出声：这时才切说话动画，等远端回复期间仍播 Idle。 */
  function markVoiceAudible() {
    gate().markAudible(Date.now());
    setSpeaking(true);
  }

  /** 真正开始往扬声器送这一轮。返回的 signal 被打断时停播。出声前不把形象切成说话。 */
  function startPlayback(): AbortController {
    const previous = playbackAbortRef.current;
    playbackAbortRef.current = null;
    previous?.abort();
    gate().endPlayback(Date.now());
    const ac = new AbortController();
    playbackAbortRef.current = ac;
    gate().armPlayback();
    aiSpeakingRef.current = true;
    setSpeaking(false);
    return ac;
  }

  function stopPlayback(ac: AbortController) {
    if (playbackAbortRef.current !== ac) return;
    playbackAbortRef.current = null;
    gate().endPlayback(Date.now());
    aiSpeakingRef.current = false;
    setSpeaking(false);
  }

  playbackCtlRef.current.start = startPlayback;
  playbackCtlRef.current.stop = stopPlayback;

  useEffect(() => {
    if (!voiceSupported) return;

    // 退房：断开语音通道；开房后再预连。按钮只负责开/关麦。
    if (stayClosed) {
      const gen = ++asrBootGenRef.current;
      void (async () => {
        closeGuestMic(false);
        if (asrBootGenRef.current !== gen) return;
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

    let cancelled = false;
    const bootGen = ++asrBootGenRef.current;
    // 语音画像预热（音色来自 AI 账号）；失败不影响使用
    void api("/v1/ai/voice/profile").catch(() => undefined);

    const bootAsr = async () => {
      setAsrReady(false);
      try {
        asrRef.current?.close();
        asrRef.current = null;
        const asr = await prepareAsrSession({
          token: tokenRef.current,
          onPartial: (partial) => {
            if (partial.trim()) recognizedPartialRef.current = partial;
            if (!voiceInputOnRef.current) return;
            if (gateRef.current?.suppressTranscript(Date.now())) {
              setText("");
              return;
            }
            setText(partial);
            // 识别一有字就重算关麦倒计时
            noteValidSpeech(partial);
          },
          multilingual: true,
          onUtterance: (utterance, language) => {
            asrLanguageRef.current = language ?? "";
            if (utterance.trim()) {
              recognizedPartialRef.current = utterance;
              noteValidSpeech(utterance);
            }
            void fnsRef.current?.autoSendUtterance(utterance);
          },
          onSpeech: () => {
            // 一句话识别要等停顿才出字。客人还在说时，按开口声音重算关麦倒计时。
            if (!voiceInputOnRef.current) return;
            armMicIdleTimer();
          },
          onLost: (lostErr) => {
            if (cancelled || asrBootGenRef.current !== bootGen) return;
            setAsrReady(false);
            try {
              asrRef.current?.close();
            } catch {
              /* ignore */
            }
            asrRef.current = null;
            if (voiceInputOnRef.current) {
              setVoiceError(lostErr.message || t("语音识别中断，正在重连…"));
            }
            setTimeout(() => {
              if (!cancelled && asrBootGenRef.current === bootGen) void bootAsr();
            }, 500);
          },
        });
        if (cancelled || asrBootGenRef.current !== bootGen) {
          asr.close();
          return;
        }
        asrRef.current = asr;
        // 新会话默认不收麦。按客人当前开/关意图对齐，禁止页面开麦、系统却闭麦不传音频
        syncGuestMicPipeline();
        setAsrReady(true);
        // 识别通道就绪：语音/麦克风相关的旧提示作废
        clearErrorOf("voice", "mic", "network");
      } catch (err) {
        if (cancelled || asrBootGenRef.current !== bootGen) return;
        setAsrReady(false);
        asrRef.current = null;
        setVoiceError(errorMessage(err, t("语音服务预连接失败")));
        setTimeout(() => {
          if (!cancelled && asrBootGenRef.current === bootGen) void bootAsr();
        }, 2_000);
      }
    };

    void bootAsr();
    // 已永久授权则静默对齐系统麦；未授权不在开房时强弹窗，留给「开麦」一次申请
    void primeMicrophoneAccess().then(async (state) => {
      if (cancelled) return;
      if (state === "denied") {
        setError(
          getNativeVoice()
            ? t("没有麦克风权限：请在系统设置里允许本应用使用麦克风")
            : t("麦克风已被拒绝，请在地址栏锁头允许后重试开麦"),
          "mic",
        );
        return;
      }
      // 开房就把设备拉起来。权限查询不到也直接要麦，不拖到第一次开麦
      if (micRef.current?.capturing) return;
      const mic = new PcmMicStreamer();
      try {
        await mic.start(
          null,
          (level01) => fnsRef.current?.onWarmLevel(level01),
          (label) => setMicDeviceLabel(label),
          (pcm) => fnsRef.current?.onGateFrame(pcm),
        );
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
      unsentRef.current.clear();
      releaseSharedVoiceSocket();
    };
  }, [api, session.accountId, voiceSupported, stayClosed]);

  // ---------- 数据：历史 / 任务 / 员工转述 ----------

  async function loadHistory(isCancelled: () => boolean) {
    const data = await api<{
      stay_id: string | null;
      items: Array<{ id: string; role: "guest" | "ai"; body: string; created_at?: string }>;
    }>("/v1/ai/guest-history", {
      query: { room_id: session.roomId, stay_id: session.stayId },
    });
    if (isCancelled()) return;
    const items = data.items ?? [];
    if (!items.length) {
      setTurns([
        {
          id: "welcome",
          role: "ai",
          body: welcomeFor(aiKind, isGuest),
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }
    const delivered = deliveredReplyRef.current;
    const mapped = items.map((item) => ({
      id: item.id,
      role: item.role,
      body: item.body,
      ...(item.created_at ? { createdAt: item.created_at } : {}),
    }));
    if (delivered && getLocale() !== delivered.locale) {
      for (let i = mapped.length - 1; i >= 0; i--) {
        const row = mapped[i]!;
        if (row.role !== "ai") continue;
        const historyLocale = detectSpokenLocale(row.body);
        if (historyLocale && historyLocale !== delivered.locale) row.body = delivered.body;
        break;
      }
    } else if (delivered && getLocale() === delivered.locale) {
      deliveredReplyRef.current = null;
    }
    setTurns(mapped);
  }

  async function loadTasks(isCancelled: () => boolean) {
    const data = await api<{ items: GuestTaskItem[] }>("/v1/tasks", {
      query: {
        hotel_id: session.hotelId,
        branch_id: session.branchId,
        room_id: session.roomId,
      },
    });
    if (isCancelled()) return;
    setTasks(data.items ?? []);
  }

  /**
   * 员工（经理/老板/前台）回复由服务端转述并幂等落成 AI 气泡，接口无游标，
   * 只返回「本次新转述」。这里按 guest_message_id 去重后追加气泡，并（开启播报时）朗读。
   */
  async function loadStaffReplies(isCancelled: () => boolean) {
    const data = await api<StaffReplyResponse>("/v1/ai/staff-replies");
    if (isCancelled()) return;
    const fresh: Array<{ id: string; body: string; createdAt: string }> = [];
    for (const item of data.items ?? []) {
      const id = item.guest_message_id || `staff-${item.message_id}`;
      if (seenStaffRef.current.has(id)) continue;
      seenStaffRef.current.add(id);
      const body = (item.paraphrase || item.body || "").trim();
      if (!body) continue;
      fresh.push({ id, body, createdAt: item.created_at ?? new Date().toISOString() });
    }
    if (!fresh.length) return;
    // 历史里已有同 id 气泡（刷新后读到的落盘数据）则不再重复追加/朗读
    const known = new Set(turnsRef.current.map((row) => row.id));
    const toAdd = fresh.filter((item) => !known.has(item.id));
    if (!toAdd.length) return;
    setTurns((rows) => {
      const present = new Set(rows.map((row) => row.id));
      const add = toAdd
        .filter((item) => !present.has(item.id))
        .map((item) => ({
          id: item.id,
          role: "ai" as const,
          body: item.body,
          createdAt: item.createdAt,
        }));
      return add.length ? [...rows, ...add] : rows;
    });
    if (voiceEnabledRef.current) {
      for (const item of toAdd) {
        staffSpeakChainRef.current = staffSpeakChainRef.current
          .then(async () => {
            if (!voiceEnabledRef.current) return undefined;
            speakingTextRef.current = item.body;
            const ac = playbackCtlRef.current.start();
            try {
              return await speakTextStream({
                token: tokenRef.current,
                text: item.body,
                signal: ac.signal,
                onAudible: () => {
                  gateRef.current?.markAudible(Date.now());
                  setSpeaking(true);
                },
              });
            } finally {
              playbackCtlRef.current.stop(ac);
            }
          })
          .catch(() => undefined);
      }
    }
  }

  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    void loadTasks(isCancelled).catch(() => undefined);
    // 先读历史再取员工转述，避免历史覆盖刚转述的气泡；未开放住次时不拉
    if (!stayClosed) {
      void loadHistory(isCancelled)
        .catch(() => undefined)
        .then(() => loadStaffReplies(isCancelled))
        .catch(() => undefined);
    }
    const timer = setInterval(() => {
      void loadTasks(isCancelled).catch(() => undefined);
      if (!stayClosed) {
        // 另一登录端刚说的话，靠历史对齐；本端正在流式回复时不要覆盖气泡
        if (!streamingRef.current) void loadHistory(isCancelled).catch(() => undefined);
        void loadStaffReplies(isCancelled).catch(() => undefined);
      }
    }, TASK_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    api,
    session.accountId,
    session.hotelId,
    session.branchId,
    session.roomId,
    session.stayId,
    stayClosed,
    aiKind,
  ]);

  useAccountRealtime(session, (event) => {
    if (stayClosed) return;
    if (event.type !== "chat.message.created" && event.type !== "realtime.connected") return;
    if (streamingRef.current) return;
    void loadHistory(() => false)
      .catch(() => undefined)
      .then(() => loadStaffReplies(() => false))
      .catch(() => undefined);
    void loadTasks(() => false).catch(() => undefined);
  });

  const notices = useMemo(() => buildNotices(tasks, session.roomId), [tasks, session.roomId, locale]);

  const localeBootRef = useRef(locale);
  useEffect(() => {
    setTurns((rows) => {
      if (rows.length === 1 && rows[0]?.id === "welcome") {
        return [
          {
            ...rows[0],
            body: stayClosed ? t(CLOSED_STAY_WELCOME) : welcomeFor(aiKind, isGuest),
          },
        ];
      }
      return rows;
    });
    if (localeBootRef.current === locale) return;
    localeBootRef.current = locale;
    if (!stayClosed && !streamingRef.current) {
      void loadHistory(() => false).catch(() => undefined);
    }
    // 只在语言变化时刷新欢迎语和历史译文
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  useEffect(() => {
    if (notices.length <= 1) {
      setNoticeIndex(0);
      return;
    }
    const timer = setInterval(() => {
      setNoticeIndex((current) => (current + 1) % notices.length);
    }, NOTICE_ROTATE_MS);
    return () => clearInterval(timer);
  }, [notices.length]);

  /**
   * 开麦后开始（或在识别到有效语音后重新开始）倒计时。
   * 到点只走关麦，和手动点「关麦」同一条路径，不断开语音服务。
   */
  function armMicIdleTimer() {
    clearMicIdleTimer();
    if (aiKind !== "room" || !voiceInputOnRef.current) return;
    const waitMs = micIdleCloseMsRef.current;
    micIdleTimerRef.current = setTimeout(() => {
      micIdleTimerRef.current = null;
      if (!voiceInputOnRef.current) return;
      // 还在说：一句话识别这时往往还没出字，不能关麦
      if (asrRef.current?.isHearingSpeech()) {
        armMicIdleTimer();
        return;
      }
      closeGuestMic(true);
    }, waitMs);
  }

  /** 识别出字后重算关麦时间。回声和空结果不算。说话过程中的重算走 onSpeech。 */
  function noteValidSpeech(text: string) {
    if (!voiceInputOnRef.current) return;
    if (!text.trim()) return;
    if (gateRef.current?.suppressTranscript(Date.now())) return;
    armMicIdleTimer();
  }

  useEffect(() => {
    if (aiKind !== "room") return;
    if (stayClosed) {
      setTurns([
        {
          id: "welcome",
          role: "ai",
          body: t(CLOSED_STAY_WELCOME),
          createdAt: new Date().toISOString(),
        },
      ]);
      setText("");
      return;
    }
    // 开房：历史由数据 effect 拉取；默认关麦
    closeGuestMic(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiKind, stayClosed]);

  useEffect(() => {
    return () => {
      clearMicIdleTimer();
      clearHearWatch();
      clearCloseFlushTimer();
    };
  }, []);

  useEffect(() => {
    if (aiKind !== "room") return;
    let cancelled = false;
    const loadIdle = async () => {
      try {
        const res = await api<{ idle_close_seconds?: number }>("/v1/hotel/guest-mic-idle");
        if (cancelled) return;
        const seconds = Number(res.idle_close_seconds);
        micIdleCloseMsRef.current =
          Number.isInteger(seconds) && seconds >= 3 && seconds <= 60
            ? seconds * 1000
            : DEFAULT_MIC_IDLE_CLOSE_SEC * 1000;
      } catch {
        /* 读不到就继续用当前值，默认 5 秒 */
      }
    };
    void loadIdle();
    const timer = setInterval(() => void loadIdle(), MIC_IDLE_SETTING_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [aiKind, api, session.accountId]);

  // ---------- 对话回合 ----------

  function interruptAi(reason: "barge" | "cancel" = "barge") {
    const turnId = activeTurnIdRef.current;
    const playback = playbackAbortRef.current;
    playbackAbortRef.current = null;
    playback?.abort();
    gate().endPlayback(Date.now());
    // 只 abort，不清 turnAbortRef：回合自己的 finally 负责收尾（新回合接管后不会误重置）
    turnAbortRef.current?.abort();
    try {
      speakerRef.current?.abort();
    } catch {
      /* ignore */
    }
    speakerRef.current = null;
    aiSpeakingRef.current = false;
    speakingTextRef.current = "";
    setSpeaking(false);
    if (reason === "barge" && turnId) {
      setTurns((rows) => rows.map((row) => (row.id === turnId ? markInterrupted(row) : row)));
    }
  }

  async function sendText(contentRaw: string) {
    const content = contentRaw.trim();
    if (!content || stayClosed) return;
    asrLanguageRef.current = "";
    dropUnsentText();
    if (busyRef.current) {
      // 用户又开口：打断当前 AI 播报/模型流，再处理新一句
      interruptAi("barge");
      busyRef.current = false;
      setBusy(false);
    }
    setBusy(true);
    busyRef.current = true;
    streamingRef.current = true;
    setError(null);
    const nowIso = new Date().toISOString();
    const thinkingId = `t-${Date.now()}`;
    const guestTurnId = `g-${Date.now()}`;
    activeTurnIdRef.current = thinkingId;
    setTurns((rows) => [
      ...rows,
      { id: guestTurnId, role: "guest", body: content, createdAt: nowIso },
      { id: thinkingId, role: "ai", body: t("稍等，正在安排…"), createdAt: nowIso },
    ]);
    setText("");
    const abort = new AbortController();
    turnAbortRef.current = abort;
    let replyStarted = false;
    let speaker: SpeakerHandle | null = null;
    let playback: AbortController | null = null;
    // 已知断线先探一次。连不上就不去等播报通道，马上告诉客人
    const reachable = connection.online() || (await connection.probe());
    // 开麦时保持收听。出声前不把回声当打断；出声后由能量地板和确认窗裁决。
    if (reachable && !abort.signal.aborted && voiceEnabledRef.current) {
      playback = startPlayback();
      try {
        speaker = await createStreamingSpeaker({
          token: tokenRef.current,
          signal: playback.signal,
          onAudible: markVoiceAudible,
        });
        speakerRef.current = speaker;
      } catch {
        speaker = null;
        speakerRef.current = null;
        stopPlayback(playback);
        playback = null;
      }
    }
    try {
      const outcome: { done: TurnDonePayload | null; error: string | null } = {
        done: null,
        error: null,
      };
      if (!reachable) throw new ApiClientError(0, "network_error", "offline");
      await http.stream("POST", "/v1/ai/turns/stream", {
        body: {
          hotel_id: session.hotelId,
          branch_id: session.branchId,
          room_id: session.roomId,
          text: content,
          client_message_id: thinkingId,
        },
        signal: abort.signal,
        onEvent: (event) => {
          if (event.event === "delta") {
            const replyText = (event.data as { reply_text?: string } | null)?.reply_text;
            if (!replyText || abort.signal.aborted) return;
            replyStarted = true;
            speakingTextRef.current = replyText;
            setTurns((rows) =>
              rows.map((row) => (row.id === thinkingId ? { ...row, body: replyText } : row)),
            );
            speaker?.pushCumulativeText(replyText);
          } else if (event.event === "done") {
            outcome.done = event.data as TurnDonePayload;
          } else if (event.event === "error") {
            outcome.error = (event.data as { message?: string } | null)?.message ?? "turn failed";
          }
        },
      });
      if (abort.signal.aborted) return;
      if (outcome.error) throw new Error(outcome.error);
      if (!outcome.done) throw new Error(t("流式响应未完成"));
      streamingRef.current = false;
      void loadHistory(() => false).catch(() => undefined);
      const streamed = speakingTextRef.current.trim();
      let reply = replyFromDone(outcome.done);
      const streamedLocale = detectSpokenLocale(streamed);
      const doneLocale = detectSpokenLocale(reply);
      // 流式已经用客人的语言说过一遍，结束包若被翻成另一种语言，保留先说的那句
      if (streamed && streamedLocale && doneLocale && streamedLocale !== doneLocale) {
        reply = streamed;
      }
      speakingTextRef.current = reply;
      const replyLocale = detectSpokenLocale(reply) ?? getLocale();
      deliveredReplyRef.current = { body: reply, locale: replyLocale };
      setTurns((rows) =>
        rows.map((row) => (row.id === thinkingId ? { ...row, body: reply } : row)),
      );
      if (reply !== streamed) speaker?.pushCumulativeText(reply);
      if (abort.signal.aborted) return;
      if (speaker) {
        await speaker.finish().catch(async () => {
          if (abort.signal.aborted) return;
          const ac = playback ?? startPlayback();
          playback = ac;
          await speakTextStream({
            token: tokenRef.current,
            text: reply,
            signal: ac.signal,
            onAudible: markVoiceAudible,
          });
        });
      } else if (voiceEnabledRef.current && !abort.signal.aborted) {
        const ac = playback ?? startPlayback();
        playback = ac;
        await speakTextStream({
          token: tokenRef.current,
          text: reply,
          signal: ac.signal,
          onAudible: markVoiceAudible,
        }).catch(() => undefined);
      }
      void loadTasks(() => false).catch(() => undefined);
    } catch (err) {
      if (abort.signal.aborted || isAbortError(err)) {
        // 打断：保留已展示内容；回合开始前就被打断时，刚建好的播报通道也要收掉
        try {
          speaker?.abort();
        } catch {
          /* ignore */
        }
      } else {
        speaker?.abort();
        const unreachable = isUnreachableError(err);
        // 没送到服务器：气泡撤掉，原话放回输入框，连上后可以直接再发
        const unsent = unreachable && !replyStarted;
        setTurns((rows) => rows.filter((row) => row.id !== thinkingId && !(unsent && row.id === guestTurnId)));
        if (unsent) setText((current) => current || content);
        setError(errorMessage(err, t("发送失败")), unreachable ? "network" : "other");
      }
    } finally {
      if (playback) stopPlayback(playback);
      if (speakerRef.current === speaker) speakerRef.current = null;
      // 已被新回合接管（用户插话）则不要重置共享状态
      if (turnAbortRef.current === abort) {
        turnAbortRef.current = null;
        streamingRef.current = false;
        setBusy(false);
        busyRef.current = false;
        activeTurnIdRef.current = null;
        if (!playbackAbortRef.current) {
          aiSpeakingRef.current = false;
          setSpeaking(false);
        }
      }
    }
  }

  async function autoSendUtterance(utterance: string) {
    const content = utterance.trim();
    if (!content) return;
    // 尾包单字/纯标点不自动发送，避免打断正在播的回复
    if (isTrivialUtterance(content)) return;
    if (!voiceInputOnRef.current) {
      // 关麦后晚到的这一句：发出去并清掉，避免第二次开麦把旧字带出去
      clearCloseFlushTimer();
      recognizedPartialRef.current = "";
      unsentRef.current.clear();
      if (!alreadyFlushedOnClose(content)) {
        sendRecognizedVoice(content);
        closeFlushSentRef.current = content;
      }
      setText("");
      return;
    }
    if (content === lastAutoSentRef.current && !unsentRef.current.text) return;
    if (gate().observeUtterance(content, Date.now()) === "stash") {
      // 播报中的回声丢掉。客人新说的一句则马上停播，再交给发送。
      if (isPlaybackEcho(content, speakingTextRef.current)) return;
      interruptAi("barge");
    }
    noteValidSpeech(content);
    recognizedPartialRef.current = "";
    setText("");
    scheduleHandover(content);
  }

  useEffect(() => {
    fnsRef.current = { autoSendUtterance, onWarmLevel, onGateFrame };
  });

  async function send() {
    await sendText(text);
  }

  // ---------- 麦克风开关 ----------

  async function openGuestMic() {
    if (stayClosed || !voiceSupported) return;
    if (voiceInputOnRef.current) {
      // 页面已是开麦：再对齐一次管道，避免按钮开着却没在传音频
      syncGuestMicPipeline();
      return;
    }
    setError(null);
    lastAutoSentRef.current = "";
    // 上一轮关麦后若还有晚到的字，先收尾发出去，再开新一轮
    finishCloseFlush();
    closeFlushSentRef.current = "";
    dropUnsentText();
    setText("");

    if (!asrRef.current || !asrReady) {
      setError(t("语音服务还在接通，请稍后再开麦"), "voice");
      return;
    }

    // 设备在开房时已打开。这里只开始发送：先把约 0.5 秒缓存补上，再接实时流
    markGuestMicOpen(true);
    setMicLevel(0);
    armMicIdleTimer();
    // 先开接受并转发；内部会把开麦前已有的识别结果丢掉
    syncGuestMicPipeline();

    let mic = micRef.current;
    heardEnergyRef.current = false;
    clearHearWatch();
    hearWatchTimerRef.current = setTimeout(() => {
      hearWatchTimerRef.current = null;
      if (voiceInputOnRef.current && !heardEnergyRef.current) {
        if (getNativeVoice()) {
          setError(t("几乎没有听到声音，请检查麦克风是否被遮挡或被其他应用占用"), "mic");
          return;
        }
        const name = micRef.current?.deviceLabel || t("未知设备");
        setError(
          t(
            "当前跟到的是「{name}」，但几乎无声。请对照系统「声音 → 输入」是否同一只麦，并确认地址栏已允许麦克风",
            { name },
          ),
          "mic",
        );
      }
    }, HEAR_WATCH_MS);
    try {
      if (!mic?.capturing) {
        mic = new PcmMicStreamer();
        micRef.current = mic;
        await mic.start(
          null,
          (level01) => fnsRef.current?.onWarmLevel(level01),
          (label) => setMicDeviceLabel(label),
          (pcm) => fnsRef.current?.onGateFrame(pcm),
        );
      }
      if (!voiceInputOnRef.current) {
        syncGuestMicPipeline();
        return;
      }
      // 采集可能刚拉起来，或识别会话刚重连：再按开麦意图对齐一次
      syncGuestMicPipeline();
      setMicDeviceLabel(mic.deviceLabel);
    } catch (err) {
      closeGuestMic(false);
      setMicDeviceLabel("");
      setError(errorMessage(err, t("无法开启麦克风")), "mic");
      await micRef.current?.stop();
      micRef.current = null;
    }
  }

  async function toggleVoiceInput() {
    if (voiceInputOnRef.current) {
      closeGuestMic();
    } else {
      await openGuestMic();
    }
  }

  // ---------- 展示用派生值 ----------

  const currentNotice = notices[noticeIndex] ?? notices[0] ?? null;

  const figureLabel = stayClosed
    ? t("未开放")
    : speaking
      ? t("正在说…")
      : voiceInputOn
        ? micDeviceLabel
          ? t("正在听 · {device}", { device: micDeviceLabel })
          : t("正在听…")
        : asrReady
          ? t("语音已接通·麦关")
          : voiceSupported
            ? t("语音接通中…")
            : t("AI 形象");

  const placeholder = stayClosed
    ? t("未开放，暂不可输入")
    : voiceInputOn
      ? t("正在听…说完会自动发送")
      : t("直接说需求，例如：送两瓶水");

  const micButtonLabel = !asrReady && !voiceInputOn ? t("接通中…") : voiceInputOn ? t("关麦") : t("开麦");

  /** 未开麦时的状态提示（开麦中改显示音量条，见 micInputText / micMeterHint） */
  const listenHint = voiceInputOn || stayClosed
    ? null
    : asrReady
      ? t("开房后语音服务已接通，点麦克风图标即可说话")
      : voiceSupported
        ? t("正在接通语音服务…")
        : null;

  return {
    // 头部
    title: session.displayName,
    subtitle: stayClosed ? t(CLOSED_STAY_SUBTITLE) : subtitleFor(aiKind, isGuest),
    avatarLetter: avatarLetter(session.displayName),
    /** 客房 AI 账号：麦克风要做得显眼，方便客人一眼看到 */
    emphasizeMic: session.role === "ai" && aiKind === "room",
    stayClosed,
    closedBannerText: t(CLOSED_STAY_BANNER),
    // 对话
    turns,
    text,
    setText,
    busy,
    error,
    send,
    sendDisabled: busy || !text.trim() || stayClosed,
    /** 发送按钮的无障碍标签 */
    sendLabel: t("发送"),
    placeholder,
    // 公告
    notices,
    currentNotice,
    noticeIndex,
    // 语音
    voiceSupported,
    voiceInputOn,
    asrReady,
    voiceEnabled,
    toggleVoiceEnabled: () => setVoiceEnabled((value) => !value),
    /** 语音播报开关按钮的无障碍标签 */
    voiceToggleLabel: voiceEnabled ? t("关闭语音播报") : t("开启语音播报"),
    speaking,
    micDeviceLabel,
    micLevel,
    micLevelPercent: Math.round(Math.min(1, micLevel) * 100),
    micInputText: t("跟随系统输入：{device}", { device: micDeviceLabel || t("获取中…") }),
    micMeterHint: t(MIC_METER_HINT),
    micDisabled: stayClosed || (!voiceInputOn && !asrReady),
    micButtonLabel,
    listenHint,
    figureLabel,
    toggleVoiceInput,
    /** 客房 AI 未开麦：麦克风旁显示「请点击我」和波纹 */
    showMicIdleHint: session.role === "ai" && aiKind === "room" && !stayClosed && !voiceInputOn,
    micIdleHintText: t("请点击我"),
  };
}

export type GuestAiView = ReturnType<typeof useGuestAi>;
