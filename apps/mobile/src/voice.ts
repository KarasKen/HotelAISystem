/**
 * 移动端语音：Socket.IO `/voice` 真流式 ASR/TTS。
 * - 原生 App / Expo Web 都走 WebSocket，不依赖 fetch duplex
 * - TTS 边收 LLM delta 边播，保证 AI 第一时间开口
 */

import { io, type Socket } from "socket.io-client";
import { resolveApiBase } from "./apiBase";

function voiceSocketOrigin(): string {
  // Socket.IO 直连 API（CORS 已放行），避免 Metro 代理丢 WebSocket upgrade
  return (process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

function canUseBrowserVoice(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Audio !== "undefined" &&
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof ReadableStream !== "undefined"
  );
}

function friendlyMediaError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const name = error instanceof Error ? error.name : "";
  if (
    /Permission denied|NotAllowedError|PermissionDeniedError/i.test(message) ||
    name === "NotAllowedError"
  ) {
    return "浏览器未授权麦克风：请点地址栏锁头允许麦克风后重试";
  }
  if (/NotFoundError|DevicesNotFound/i.test(message) || name === "NotFoundError") {
    return "未检测到麦克风设备";
  }
  if (/NotReadableError|TrackStartError/i.test(message) || name === "NotReadableError") {
    return "麦克风被其他程序占用，请关闭后重试";
  }
  return message || "无法开启麦克风";
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / 16000;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)]!));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/** 对客页生命周期内复用同一条 /voice 通道（ASR 保活 + TTS 共用，不在单次会话后断开） */
let sharedSocket: Socket | null = null;
let sharedToken: string | null = null;
let sharedConnecting: Promise<Socket> | null = null;

function createVoiceSocket(token: string): Socket {
  return io(`${voiceSocketOrigin()}/voice`, {
    path: "/socket.io",
    auth: { token },
    transports: ["websocket"],
    upgrade: false,
    reconnection: false,
    timeout: 8_000,
  });
}

async function waitSocketConnected(socket: Socket): Promise<void> {
  if (socket.connected) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("语音通道连接超时")), 8_000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", (error) => {
      clearTimeout(timer);
      const msg = error instanceof Error ? error.message : "语音通道连接失败";
      reject(new Error(/unauthorized/i.test(msg) ? "语音通道鉴权失败，请重新登录" : msg));
    });
  });
}

async function ensureSharedVoiceSocket(token: string): Promise<Socket> {
  if (sharedSocket?.connected && sharedToken === token) return sharedSocket;
  if (sharedConnecting && sharedToken === token) return sharedConnecting;

  if (sharedSocket && sharedToken !== token) {
    try {
      sharedSocket.disconnect();
    } catch {
      /* ignore */
    }
    sharedSocket = null;
  }

  sharedToken = token;
  sharedConnecting = (async () => {
    const socket = createVoiceSocket(token);
    await waitSocketConnected(socket);
    sharedSocket = socket;
    socket.on("disconnect", () => {
      if (sharedSocket === socket) {
        sharedSocket = null;
      }
    });
    return socket;
  })();

  try {
    return await sharedConnecting;
  } finally {
    sharedConnecting = null;
  }
}

/** 进页预连 Socket（识别会话由 prepareAsrSession 接着拉起） */
export async function preconnectVoice(token: string): Promise<void> {
  if (!token || !canUseBrowserVoice()) return;
  await ensureSharedVoiceSocket(token).catch(() => undefined);
}

/** 离开对客页时释放共享通道 */
export function releaseSharedVoiceSocket(): void {
  try {
    sharedSocket?.disconnect();
  } catch {
    /* ignore */
  }
  sharedSocket = null;
  sharedToken = null;
  sharedConnecting = null;
}

/** 虚拟/透传麦：Chrome 常把「通讯默认」指到这里，和系统「讲话/录制」设备不一致 */
const VIRTUAL_MIC_RE =
  /oculus|virtual audio|oray|meta virtual|vb-?audio|cable|steam streaming|nvidia broadcast|idd|virtual microphone|虚拟/i;

function stripDefaultPrefix(label: string): string {
  return label.replace(/^default\s*[-–—:：]\s*/i, "").trim();
}

function isVirtualMicLabel(label: string): boolean {
  return VIRTUAL_MIC_RE.test(label || "");
}

function scoreMicLabel(label: string): number {
  const name = label.trim();
  if (!name) return 0;
  if (isVirtualMicLabel(name)) return -100;
  if (/realtek/i.test(name)) return 80;
  if (/microphone|麦克风/i.test(name)) return 40;
  return 10;
}

function labelsLooselyMatch(a: string, b: string): boolean {
  const x = stripDefaultPrefix(a).toLowerCase();
  const y = stripDefaultPrefix(b).toLowerCase();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

let micPermissionPrimed = false;

async function ensureMicPermission(): Promise<void> {
  if (micPermissionPrimed) return;
  let probe: MediaStream | null = null;
  try {
    probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    micPermissionPrimed = true;
  } catch (error) {
    throw new Error(friendlyMediaError(error));
  } finally {
    probe?.getTracks().forEach((t) => t.stop());
  }
}

/**
 * 解析「此刻系统应生效」的输入麦：
 * 1) 读 browser 的 default 条目 label（会随 Windows 默认输入变化）
 * 2) 若 default 落在虚拟通讯麦，则改选非虚拟实体麦（对齐系统「讲话或录制」）
 */
async function resolveSystemActiveMic(opts?: {
  skipPermissionProbe?: boolean;
}): Promise<{ deviceId: string; label: string }> {
  if (!opts?.skipPermissionProbe) {
    await ensureMicPermission();
  }

  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === "audioinput" && d.deviceId,
  );
  const physical = inputs.filter(
    (d) => d.deviceId !== "default" && d.deviceId !== "communications",
  );
  const defaultEntry = inputs.find((d) => d.deviceId === "default");
  const defaultName = stripDefaultPrefix(defaultEntry?.label || "");

  if (defaultName && !isVirtualMicLabel(defaultName)) {
    const matched =
      physical.find((d) => labelsLooselyMatch(d.label, defaultName)) ??
      physical.find((d) => stripDefaultPrefix(d.label).toLowerCase() === defaultName.toLowerCase());
    if (matched) {
      return { deviceId: matched.deviceId, label: matched.label || defaultName };
    }
    return { deviceId: "default", label: defaultName };
  }

  const usable = physical.filter((d) => !isVirtualMicLabel(d.label || ""));
  usable.sort((a, b) => scoreMicLabel(b.label) - scoreMicLabel(a.label));
  if (usable[0]) {
    return { deviceId: usable[0].deviceId, label: usable[0].label || "麦克风" };
  }

  const fallback = defaultEntry ?? physical[0] ?? inputs[0];
  if (!fallback?.deviceId) throw new Error("未检测到可用麦克风");
  return {
    deviceId: fallback.deviceId,
    label: stripDefaultPrefix(fallback.label || "") || "麦克风",
  };
}

async function openMicStream(deviceId: string): Promise<MediaStream> {
  const base: MediaTrackConstraints = {
    channelCount: { ideal: 1 },
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        ...base,
        deviceId: deviceId === "default" ? { ideal: "default" } : { exact: deviceId },
      },
    });
  } catch {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          ...base,
          deviceId: deviceId === "default" ? { ideal: "default" } : { ideal: deviceId },
        },
      });
    } catch (error) {
      throw new Error(friendlyMediaError(error));
    }
  }
}

export class PcmMicStreamer {
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private stream: MediaStream | null = null;
  private pending = new Int16Array(0);
  private readonly frameSamples = 3200;
  private activeDeviceId = "";
  private onFrame: ((pcm: Int16Array) => void) | null = null;
  private onLevel: ((level01: number) => void) | null = null;
  private onDevice: ((label: string) => void) | null = null;
  private followTimer: ReturnType<typeof setInterval> | null = null;
  private swapping = false;
  private stopped = true;
  private readonly onDeviceChange = () => {
    void this.syncToSystemMic();
  };
  /** 浏览器实际选中的输入设备名 */
  deviceLabel = "";

  async start(
    onFrame: (pcm: Int16Array) => void,
    onLevel?: (level01: number) => void,
    onDevice?: (label: string) => void,
  ): Promise<void> {
    if (!canUseBrowserVoice()) throw new Error("当前环境不支持麦克风流式采集");
    this.stopped = false;
    this.onFrame = onFrame;
    this.onLevel = onLevel ?? null;
    this.onDevice = onDevice ?? null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error("当前浏览器不支持音频采集");
    const context = new AudioCtx();
    this.context = context;
    const resumePromise = context.resume().catch(() => undefined);

    let preferred: { deviceId: string; label: string };
    try {
      preferred = await resolveSystemActiveMic();
    } catch (error) {
      await context.close().catch(() => undefined);
      this.context = null;
      this.stopped = true;
      throw error;
    }

    try {
      this.stream = await openMicStream(preferred.deviceId);
    } catch (error) {
      await context.close().catch(() => undefined);
      this.context = null;
      this.stopped = true;
      throw error;
    }

    await resumePromise;
    if (context.state === "suspended") {
      await context.resume().catch(() => undefined);
    }
    if (context.state !== "running") {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
      await context.close().catch(() => undefined);
      this.context = null;
      this.stopped = true;
      throw new Error("音频上下文未能启动，请再点一次「开启语音输入」");
    }

    this.dest = context.createMediaStreamDestination();
    this.bindStream(this.stream, preferred.deviceId);

    navigator.mediaDevices.addEventListener?.("devicechange", this.onDeviceChange);
    // 系统改默认麦时，部分环境不派发 devicechange，短轮询补齐「实时对齐」
    this.followTimer = setInterval(() => {
      void this.syncToSystemMic();
    }, 1500);
  }

  private bindStream(stream: MediaStream, deviceId: string) {
    if (!this.context || !this.dest) return;
    const track = stream.getAudioTracks()[0];
    const label = track?.label?.trim() || "麦克风";
    if (track && track.readyState !== "live") {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error(`麦克风轨道未激活（${label}）`);
    }

    try {
      this.processor?.disconnect();
      this.source?.disconnect();
    } catch {
      /* ignore */
    }

    this.stream = stream;
    this.activeDeviceId = deviceId;
    this.deviceLabel = label;
    this.onDevice?.(label);

    this.source = this.context.createMediaStreamSource(stream);
    const processor = this.context.createScriptProcessor(4096, 1, 1);
    this.processor = processor;
    processor.onaudioprocess = (event) => {
      if (this.stopped) return;
      const input = event.inputBuffer.getChannelData(0);
      let peak = 0;
      let sum = 0;
      for (let i = 0; i < input.length; i++) {
        const v = Math.abs(input[i]!);
        if (v > peak) peak = v;
        sum += input[i]! * input[i]!;
      }
      const rms = Math.sqrt(sum / Math.max(1, input.length));
      this.onLevel?.(Math.min(1, Math.max(peak * 1.8, rms * 3)));

      const resampled = downsampleTo16k(input, this.context!.sampleRate);
      const merged = new Int16Array(this.pending.length + resampled.length);
      merged.set(this.pending, 0);
      merged.set(resampled, this.pending.length);
      let offset = 0;
      while (offset + this.frameSamples <= merged.length) {
        const slice = merged.subarray(offset, offset + this.frameSamples);
        const copy = new Int16Array(slice.length);
        copy.set(slice);
        this.onFrame?.(copy);
        offset += this.frameSamples;
      }
      this.pending = merged.subarray(offset);
    };
    // 接到 MediaStreamDestination，避免 gain=0 被 Chrome 优化掉采音回调
    this.source.connect(processor);
    processor.connect(this.dest);
  }

  private async syncToSystemMic() {
    if (this.stopped || this.swapping || !this.context) return;
    this.swapping = true;
    try {
      const next = await resolveSystemActiveMic({ skipPermissionProbe: true });
      const currentLabel = this.deviceLabel;
      const sameId = next.deviceId === this.activeDeviceId;
      const sameLabel = labelsLooselyMatch(next.label, currentLabel);
      if (sameId && sameLabel) return;

      const fresh = await openMicStream(next.deviceId);
      const old = this.stream;
      this.bindStream(fresh, next.deviceId);
      old?.getTracks().forEach((t) => t.stop());
    } catch {
      /* 切换失败时保持旧麦，下一轮再试 */
    } finally {
      this.swapping = false;
    }
  }

  async stop(): Promise<Int16Array> {
    this.stopped = true;
    if (this.followTimer) {
      clearInterval(this.followTimer);
      this.followTimer = null;
    }
    try {
      navigator.mediaDevices.removeEventListener?.("devicechange", this.onDeviceChange);
    } catch {
      /* ignore */
    }
    const leftover = this.pending;
    this.pending = new Int16Array(0);
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.dest?.disconnect();
      await this.context?.close();
    } catch {
      /* ignore */
    }
    this.processor = null;
    this.source = null;
    this.dest = null;
    this.context = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.deviceLabel = "";
    this.activeDeviceId = "";
    this.onFrame = null;
    this.onLevel = null;
    this.onDevice = null;
    return leftover;
  }
}


export type PreparedAsrSession = {
  /** 麦克风 PCM；开麦后推入。首帧会自动停掉静音保活 */
  pushPcm: (pcm: Int16Array) => void;
  /**
   * true=进入收麦模式（仍可短暂保活直到首帧 PCM，避免 getUserMedia 空窗掐断上游）
   * false=关麦并恢复静音保活
   */
  setAcceptingMic: (on: boolean) => void;
  close: () => void;
};

const SILENCE_FRAME_SAMPLES = 3200; // 200ms @ 16kHz
const SILENCE_KEEPALIVE_MS = 200;

/**
 * 进页即拉起识别会话；未开麦时发静音帧保活。
 * 按钮只应开关麦克风，不再在这里重新建连。
 */
export async function prepareAsrSession(opts: {
  token: string;
  onPartial: (text: string) => void;
  onUtterance?: (text: string) => void;
  /** 会话意外断开（可在外部自动重连） */
  onLost?: (error: Error) => void;
}): Promise<PreparedAsrSession> {
  if (!canUseBrowserVoice()) throw new Error("当前环境不支持流式语音输入");
  const socket = await ensureSharedVoiceSocket(opts.token);

  let finalText = "";
  let closed = false;
  let acceptingMic = false;
  /** 真正收到麦 PCM 后才停保活 */
  let micAudioLive = false;
  let lastEmittedUtterance = "";
  let consumedText = "";
  let awaitingFreshSpeech = false;
  let speechSeen = false;
  let silenceFrames = 0;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  const SPEECH_RMS = 400;
  const SILENCE_FRAMES = 5; // ~1s
  const silentFrame = new Int16Array(SILENCE_FRAME_SAMPLES);

  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  let readySettled = false;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolve();
    };
    rejectReady = (error) => {
      if (readySettled) return;
      readySettled = true;
      reject(error);
    };
  });

  const stopKeepalive = () => {
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
  };

  const startKeepalive = () => {
    stopKeepalive();
    if (closed || micAudioLive) return;
    keepaliveTimer = setInterval(() => {
      if (closed || micAudioLive) return;
      socket.emit("asr.audio", { pcm_base64: int16ToBase64(silentFrame) });
    }, SILENCE_KEEPALIVE_MS);
  };

  const emitUtterance = (raw: string) => {
    if (!acceptingMic) return;
    let text = raw.trim();
    if (!text) return;
    if (consumedText && text.startsWith(consumedText)) {
      text = text.slice(consumedText.length).trim();
    }
    if (!text || text === lastEmittedUtterance) return;
    lastEmittedUtterance = text;
    consumedText = (finalText || raw).trim();
    awaitingFreshSpeech = true;
    opts.onUtterance?.(text);
  };

  const detachAsrHandlers = () => {
    socket.off("asr.ready", onReady);
    socket.off("asr.delta", onDelta);
    socket.off("asr.done", onDone);
    socket.off("asr.error", onError);
    socket.off("disconnect", onDisconnect);
  };

  const lose = (error: Error) => {
    if (closed) return;
    closed = true;
    stopKeepalive();
    detachAsrHandlers();
    rejectReady(error);
    opts.onLost?.(error);
  };

  const onDelta = (data: {
    text?: string;
    definite?: boolean;
    definite_utterance?: string;
  }) => {
    const text = data.text ?? "";
    if (text) {
      finalText = text;
      if (acceptingMic) {
        const display =
          consumedText && text.startsWith(consumedText)
            ? text.slice(consumedText.length).trim() || text
            : text;
        opts.onPartial(display);
      }
    }
    if (data.definite) {
      emitUtterance(data.definite_utterance || text);
    }
  };
  const onDone = () => {
    lose(new Error("语音识别会话已结束"));
  };
  const onError = (data: { message?: string }) => {
    lose(new Error(data.message ?? "ASR failed"));
  };
  const onDisconnect = () => {
    lose(new Error("语音通道已断开"));
  };
  const onReady = () => resolveReady();

  socket.on("asr.ready", onReady);
  socket.on("asr.delta", onDelta);
  socket.on("asr.done", onDone);
  socket.on("asr.error", onError);
  socket.on("disconnect", onDisconnect);

  socket.emit("asr.start", { sample_rate: 16000 }, (ack?: { ok?: boolean; error?: string }) => {
    if (ack && ack.ok === false) {
      rejectReady(new Error(ack.error || "无法启动语音识别"));
    }
  });

  await Promise.race([
    ready,
    new Promise<void>((_, reject) => {
      setTimeout(() => reject(new Error("语音识别连接超时，请重试")), 10_000);
    }),
  ]);

  if (closed) throw new Error("语音识别未能就绪");
  startKeepalive();

  return {
    pushPcm: (pcm) => {
      if (!pcm.length || closed || !acceptingMic) return;
      if (!micAudioLive) {
        micAudioLive = true;
        stopKeepalive();
      }
      socket.emit("asr.audio", { pcm_base64: int16ToBase64(pcm) });

      let sum = 0;
      for (let i = 0; i < pcm.length; i++) sum += pcm[i]! * pcm[i]!;
      const rms = Math.sqrt(sum / Math.max(1, pcm.length));
      if (rms >= SPEECH_RMS) {
        if (awaitingFreshSpeech) {
          awaitingFreshSpeech = false;
          lastEmittedUtterance = "";
        }
        speechSeen = true;
        silenceFrames = 0;
      } else if (speechSeen) {
        silenceFrames += 1;
        if (silenceFrames >= SILENCE_FRAMES) {
          speechSeen = false;
          silenceFrames = 0;
          emitUtterance(finalText);
        }
      }
    },
    setAcceptingMic: (on) => {
      acceptingMic = on;
      speechSeen = false;
      silenceFrames = 0;
      if (on) {
        // 开麦瞬间先继续保活，等首帧 PCM 再停，避免授权弹窗空窗导致上游超时
        micAudioLive = false;
        if (!closed) startKeepalive();
      } else {
        micAudioLive = false;
        if (!closed) startKeepalive();
      }
    },
    close: () => {
      if (closed) return;
      closed = true;
      stopKeepalive();
      detachAsrHandlers();
      try {
        socket.emit("asr.abort", {});
      } catch {
        /* ignore */
      }
    },
  };
}

/** 整段 TTS 回落（Socket 失败时用）。 */
export async function speakTextStream(opts: { token: string; text: string }): Promise<void> {
  if (typeof Audio === "undefined") return;
  const text = opts.text.trim();
  if (!text) return;
  const base = resolveApiBase() || voiceSocketOrigin();
  const chunks: Uint8Array[] = [];
  const res = await fetch(`${base}/v1/ai/voice/tts/stream`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || `TTS 失败（${res.status}）`);
  }
  if (!res.body) throw new Error("无 TTS 响应体");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const parts = carry.split("\n\n");
    carry = parts.pop() ?? "";
    for (const part of parts) {
      const lines = part.split(/\n/);
      let event = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      try {
        const data = JSON.parse(dataLines.join("\n")) as { audio_base64?: string };
        if (event === "audio" && data.audio_base64) chunks.push(base64ToBytes(data.audio_base64));
      } catch {
        /* ignore */
      }
    }
  }
  if (!chunks.length) return;
  const parts = chunks.map((c) => {
    const copy = new Uint8Array(c.byteLength);
    copy.set(c);
    return copy;
  });
  const blob = new Blob(parts, { type: "audio/mpeg" });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  await audio.play().catch(() => undefined);
  await new Promise<void>((resolve) => {
    audio.addEventListener("ended", () => resolve(), { once: true });
    setTimeout(() => resolve(), 120_000);
  });
  URL.revokeObjectURL(url);
}

/**
 * 随 LLM reply delta 增量送入双向 TTS，边生成边播报。
 */
export async function createStreamingSpeaker(opts: { token: string }): Promise<{
  pushCumulativeText: (fullText: string) => void;
  finish: () => Promise<void>;
  abort: () => void;
}> {
  let spoken = "";
  const playQueue: Uint8Array[] = [];
  let playBusy = false;
  let streamFinished = false;

  const playNext = async () => {
    if (playBusy) return;
    const next = playQueue.shift();
    if (!next) return;
    playBusy = true;
    const copy = new Uint8Array(next.byteLength);
    copy.set(next);
    const blob = new Blob([copy], { type: "audio/mpeg" });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    try {
      await audio.play();
      await new Promise<void>((resolve) => {
        audio.addEventListener("ended", () => resolve(), { once: true });
        setTimeout(() => resolve(), 60_000);
      });
    } catch {
      /* ignore playback errors */
    } finally {
      URL.revokeObjectURL(url);
      playBusy = false;
      if (playQueue.length) void playNext();
    }
  };

  let socket: Socket;
  try {
    socket = await ensureSharedVoiceSocket(opts.token);
  } catch {
    // Socket 失败时退回整段合成
    let last = "";
    return {
      pushCumulativeText: (fullText) => {
        last = fullText.trim();
      },
      finish: async () => {
        if (last) await speakTextStream({ token: opts.token, text: last });
      },
      abort: () => {
        last = "";
      },
    };
  }

  let resolveDone!: () => void;
  let rejectDone!: (error: Error) => void;
  let doneSettled = false;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = () => {
      if (doneSettled) return;
      doneSettled = true;
      resolve();
    };
    rejectDone = (error) => {
      if (doneSettled) return;
      doneSettled = true;
      reject(error);
    };
  });

  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  let readySettled = false;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolve();
    };
    rejectReady = (error) => {
      if (readySettled) return;
      readySettled = true;
      reject(error);
    };
  });

  const onAudio = (data: { audio_base64?: string }) => {
    if (!data.audio_base64) return;
    playQueue.push(base64ToBytes(data.audio_base64));
    void playNext();
  };
  const onDone = () => {
    streamFinished = true;
    resolveReady();
    resolveDone();
  };
  const onError = (data: { message?: string }) => {
    const err = new Error(data.message ?? "TTS failed");
    rejectReady(err);
    rejectDone(err);
  };
  const onReady = () => resolveReady();

  socket.on("tts.ready", onReady);
  socket.on("tts.audio", onAudio);
  socket.on("tts.done", onDone);
  socket.on("tts.error", onError);
  socket.emit("tts.start", {});

  const detachTts = () => {
    socket.off("tts.ready", onReady);
    socket.off("tts.audio", onAudio);
    socket.off("tts.done", onDone);
    socket.off("tts.error", onError);
  };

  try {
    await Promise.race([
      ready,
      new Promise<void>((_, reject) => {
        setTimeout(() => reject(new Error("TTS 连接超时")), 12_000);
      }),
    ]);
  } catch {
    detachTts();
    try {
      socket.emit("tts.abort", {});
    } catch {
      /* ignore */
    }
    let last = "";
    return {
      pushCumulativeText: (fullText) => {
        last = fullText.trim();
      },
      finish: async () => {
        if (last) await speakTextStream({ token: opts.token, text: last });
      },
      abort: () => {
        last = "";
      },
    };
  }

  return {
    pushCumulativeText: (fullText) => {
      const next = fullText.trim();
      if (!next) return;
      if (next.startsWith(spoken)) {
        const suffix = next.slice(spoken.length);
        if (!suffix) return;
        socket.emit("tts.text", { text: suffix });
        spoken = next;
        return;
      }
      socket.emit("tts.text", { text: next });
      spoken = next;
    },
    finish: async () => {
      socket.emit("tts.end", {});
      setTimeout(() => resolveDone(), 8_000);
      await done.catch(() => undefined);
      while (playBusy || playQueue.length) {
        await new Promise((r) => setTimeout(r, 80));
        if (streamFinished && !playBusy && !playQueue.length) break;
      }
      detachTts();
      // 不 disconnect：共享通道留给预热 ASR
    },
    abort: () => {
      socket.emit("tts.abort", {});
      rejectDone(new Error("TTS aborted"));
      detachTts();
    },
  };
}

export { canUseBrowserVoice };
