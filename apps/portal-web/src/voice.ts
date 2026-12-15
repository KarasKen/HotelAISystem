import { io, type Socket } from "socket.io-client";
import { ApiError, portalAccessToken, translate } from "./api";

/** HTTP 语音辅助（TTS 整段等）；ASR 真流式走下方 Socket.IO /voice。 */
function voiceUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

/** 与 mobile 一致：Socket.IO 直连当前 API 源，不走 fetch duplex（会 Failed to fetch）。 */
function voiceSocketOrigin(): string {
  return window.location.origin;
}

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
      if (sharedSocket === socket) sharedSocket = null;
    });
    return socket;
  })();

  try {
    return await sharedConnecting;
  } finally {
    sharedConnecting = null;
  }
}

/** 开房后预连语音通道（流式 ASR/TTS），开麦只开麦 */
export async function preconnectVoice(token: string): Promise<void> {
  if (!token || typeof window === "undefined") return;
  await ensureSharedVoiceSocket(token).catch(() => undefined);
}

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

function friendlyMediaError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/Permission denied|NotAllowedError|PermissionDeniedError/i.test(message)) {
    return "浏览器未授权麦克风，请在地址栏允许麦克风后重试";
  }
  if (/NotFoundError|DevicesNotFound/i.test(message)) {
    return "未检测到麦克风设备";
  }
  if (/NotReadableError|TrackStartError/i.test(message)) {
    return "麦克风被其他程序占用，请关闭后重试";
  }
  return message || "无法开启麦克风";
}

/** 虚拟/通讯麦：常被 Chrome 当成默认，和系统「讲话或录制」不一致 */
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

const MIC_AUDIO_BASE: MediaTrackConstraints = {
  channelCount: { ideal: 1 },
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/** 若已永久授权则静默就绪；未授权不主动弹窗 */
export async function primeMicrophoneAccess(): Promise<"granted" | "prompt" | "denied" | "unknown"> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "unknown";
  try {
    const perm = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    return perm.state === "granted" || perm.state === "denied" || perm.state === "prompt"
      ? perm.state
      : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * 解析「此刻系统应生效」的输入麦（跟随 Windows 默认，但永不锁死虚拟麦）：
 * 只要存在非虚拟实体麦，就永远返回实体麦的真实 deviceId（绝不返回 "default"/
 * "communications"——它们可能被 Chrome 路由到记忆里的 Oculus，导致采到静音）。
 * default 落在虚拟麦（或读不到名）时，按 Realtek/麦克风 打分选最佳实体麦。
 */
async function resolveSystemActiveMic(): Promise<{ deviceId: string; label: string }> {
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === "audioinput" && d.deviceId,
  );
  const physical = inputs.filter(
    (d) => d.deviceId !== "default" && d.deviceId !== "communications",
  );
  const physicalUsable = physical.filter((d) => !isVirtualMicLabel(d.label || ""));
  const bestPhysical = [...physicalUsable].sort(
    (a, b) => scoreMicLabel(b.label) - scoreMicLabel(a.label),
  )[0];
  const defaultEntry = inputs.find((d) => d.deviceId === "default");
  const defaultName = stripDefaultPrefix(defaultEntry?.label || "");

  // Windows 默认输入是实体麦 → 映射到对应实体设备的真实 id（不要用 "default"）
  if (defaultName && !isVirtualMicLabel(defaultName)) {
    const matched =
      physicalUsable.find((d) => labelsLooselyMatch(d.label, defaultName)) ??
      physicalUsable.find(
        (d) => stripDefaultPrefix(d.label).toLowerCase() === defaultName.toLowerCase(),
      );
    if (matched) {
      return { deviceId: matched.deviceId, label: matched.label || defaultName };
    }
    if (bestPhysical) {
      return { deviceId: bestPhysical.deviceId, label: bestPhysical.label || defaultName };
    }
    return { deviceId: "default", label: defaultName || "系统默认麦克风" };
  }

  // Windows 默认落在虚拟麦（或读不到名）→ 选最佳非虚拟实体麦
  if (bestPhysical) {
    return { deviceId: bestPhysical.deviceId, label: bestPhysical.label || "麦克风" };
  }

  // 实在没有任何实体麦 → 用任意可用项兜底（可能是虚拟麦）
  const fallback = defaultEntry ?? physical[0] ?? inputs[0];
  if (!fallback?.deviceId) throw new Error("未检测到可用麦克风");
  return {
    deviceId: fallback.deviceId,
    label: stripDefaultPrefix(fallback.label || "") || "系统默认麦克风",
  };
}

/** 枚举全部非虚拟实体输入麦（按 Realtek/麦克风 打分排序，便于逐个 exact 尝试） */
async function listPhysicalMics(): Promise<MediaDeviceInfo[]> {
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) =>
      d.kind === "audioinput" &&
      d.deviceId &&
      d.deviceId !== "default" &&
      d.deviceId !== "communications",
  );
  const usable = inputs.filter((d) => !isVirtualMicLabel(d.label || ""));
  usable.sort((a, b) => scoreMicLabel(b.label) - scoreMicLabel(a.label));
  return usable;
}

/**
 * 用 deviceId:{exact} 锁定某个实体麦：Chrome 的站点设备记忆（常指 Oculus）无法再把
 * 我们顶回去。失败（设备被占用/拔出）返回 null，交上层尝试其它实体麦。
 */
async function openExactMic(
  deviceId: string,
): Promise<{ stream: MediaStream; deviceId: string; label: string } | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...MIC_AUDIO_BASE, deviceId: { exact: deviceId } },
    });
    const track = stream.getAudioTracks()[0];
    if (track && track.readyState !== "live") {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    return { stream, deviceId, label: track?.label?.trim() || "麦克风" };
  } catch {
    return null;
  }
}

/**
 * 开麦取流（修复「Chrome 记住 Oculus / default 指向虚拟麦 → ASR 收不到声
 * → 45000081 等包超时」）：
 * 1) 先用最朴素约束拿一次授权，不锁 Chrome 记忆的设备；
 * 2) enumerateDevices 解析 Windows 面向的实体麦；
 * 3) 若当前轨道是虚拟麦、或不等于该实体麦，用 deviceId:{exact} 强制切到实体麦
 *    （exact 让 Chrome 站点记忆无法再顶回 Oculus；不用 ideal）；
 * 4) exact 失败则逐个尝试其它实体麦；只有确实没有任何实体麦时才保留虚拟流。
 */
async function openMicStream(): Promise<{ stream: MediaStream; deviceId: string; label: string }> {
  let permStream: MediaStream;
  try {
    permStream = await navigator.mediaDevices.getUserMedia({
      audio: { ...MIC_AUDIO_BASE },
    });
  } catch (error) {
    throw new Error(friendlyMediaError(error));
  }

  const track = permStream.getAudioTracks()[0];
  const label = track?.label?.trim() || "麦克风";
  const deviceId = track?.getSettings?.().deviceId || "default";
  const currentIsVirtual = isVirtualMicLabel(label);

  let preferred: { deviceId: string; label: string } | null = null;
  try {
    preferred = await resolveSystemActiveMic();
  } catch {
    preferred = null;
  }

  // 当前轨道已经是目标实体麦（非虚拟且 id/名一致）→ 直接用，避免无谓重开
  if (
    !currentIsVirtual &&
    preferred &&
    (preferred.deviceId === deviceId || labelsLooselyMatch(preferred.label, label))
  ) {
    return {
      stream: permStream,
      deviceId: deviceId !== "default" ? deviceId : preferred.deviceId,
      label,
    };
  }

  // 需要切到实体麦：先试首选，再逐个试其它实体麦（都走 exact）
  const candidates: string[] = [];
  const preferredIsRealPhysical =
    !!preferred &&
    preferred.deviceId !== "default" &&
    preferred.deviceId !== "communications" &&
    !isVirtualMicLabel(preferred.label);
  if (preferredIsRealPhysical && preferred) candidates.push(preferred.deviceId);
  for (const dev of await listPhysicalMics()) {
    if (!candidates.includes(dev.deviceId)) candidates.push(dev.deviceId);
  }

  for (const id of candidates) {
    const exact = await openExactMic(id);
    if (exact && !isVirtualMicLabel(exact.label)) {
      permStream.getTracks().forEach((t) => t.stop());
      return exact;
    }
    exact?.stream.getTracks().forEach((t) => t.stop());
  }

  // 确实没有任何实体麦，只能保留首包流（可能是虚拟麦）
  return { stream: permStream, deviceId, label };
}

/** 播放走系统默认扬声器（支持 setSinkId 时） */
async function applySystemDefaultSink(audio: HTMLAudioElement): Promise<void> {
  const el = audio as HTMLAudioElement & {
    setSinkId?: (id: string) => Promise<void>;
  };
  if (typeof el.setSinkId !== "function") return;
  try {
    await el.setSinkId("default");
  } catch {
    /* 忽略不支持或未授权输出设备的环境 */
  }
}

type SseHandler = {
  onEvent: (event: string, data: unknown) => void;
};

async function consumeSse(res: Response, handler: SseHandler): Promise<void> {
  if (!res.body) throw new ApiError(res.status, "无流式响应体");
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
      const lines = part.split(/\r?\n/);
      let event = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      try {
        handler.onEvent(event, JSON.parse(dataLines.join("\n")));
      } catch {
        /* ignore malformed */
      }
    }
  }
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/x-ndjson",
  };
}

/** 16kHz mono PCM 采集，边录边推送约 200ms 分包；麦/跟随系统默认。 */
export class PcmMicStreamer {
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private stream: MediaStream | null = null;
  private pending = new Int16Array(0);
  private readonly frameSamples = 3200; // 200ms @ 16k
  private activeDeviceId = "";
  private deviceLabel = "";
  private stopped = false;
  /** 未开麦时留下的帧，约 3 秒（15×200ms） */
  private ring: Int16Array[] = [];
  private hold: Int16Array[] = [];
  private holding = false;
  private liveFrame: ((pcm: Int16Array) => void) | null = null;
  private readonly ringFrames = 15;
  private swapping = false;
  private followTimer: ReturnType<typeof setInterval> | null = null;
  private readonly onDeviceChange = () => {
    void this.syncToSystemMic();
  };

  async start(onFrame?: (pcm: Int16Array) => void): Promise<void> {
    this.stopped = false;
    this.liveFrame = onFrame ?? null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error("当前浏览器不支持音频采集");
    const context = new AudioCtx();
    this.context = context;
    if (context.state === "suspended") {
      await context.resume().catch(() => undefined);
    }

    let opened: { stream: MediaStream; deviceId: string; label: string };
    try {
      // 单次 ideal default；已授权时不弹窗，未授权时由「开麦」手势触发一次
      opened = await openMicStream();
    } catch (error) {
      await context.close().catch(() => undefined);
      this.context = null;
      this.stopped = true;
      throw error instanceof Error ? error : new Error(friendlyMediaError(error));
    }
    this.stream = opened.stream;

    this.dest = context.createMediaStreamDestination();
    this.bindStream(this.stream, opened.deviceId);

    navigator.mediaDevices.addEventListener?.("devicechange", this.onDeviceChange);
    this.followTimer = setInterval(() => {
      void this.syncToSystemMic();
    }, 1500);
  }

  private bindStream(stream: MediaStream, deviceId: string) {
    if (!this.context || !this.dest) return;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
    } catch {
      /* ignore */
    }
    this.stream = stream;
    this.activeDeviceId = deviceId;
    this.deviceLabel = stream.getAudioTracks()[0]?.label?.trim() || "麦克风";

    this.source = this.context.createMediaStreamSource(stream);
    const processor = this.context.createScriptProcessor(4096, 1, 1);
    this.processor = processor;
    processor.onaudioprocess = (event) => {
      if (this.stopped) return;
      const input = event.inputBuffer.getChannelData(0);
      const resampled = downsampleTo16k(input, this.context!.sampleRate);
      const merged = new Int16Array(this.pending.length + resampled.length);
      merged.set(this.pending, 0);
      merged.set(resampled, this.pending.length);
      let offset = 0;
      while (offset + this.frameSamples <= merged.length) {
        const slice = merged.subarray(offset, offset + this.frameSamples);
        const copy = new Int16Array(slice.length);
        copy.set(slice);
        this.noteFrame(copy);
        offset += this.frameSamples;
      }
      this.pending = merged.subarray(offset);
    };
    // 接到 MediaStreamDestination，避免 gain=0 被 Chrome 优化掉采音回调
    this.source.connect(processor);
    processor.connect(this.dest);
  }

  /** 当前实际在采的麦名（开房预热后即可读） */
  get activeLabel(): string {
    return this.deviceLabel;
  }

  get capturing(): boolean {
    return !this.stopped && Boolean(this.context);
  }

  private noteFrame(frame: Int16Array) {
    if (this.holding) {
      this.hold.push(frame);
      return;
    }
    if (this.liveFrame) {
      this.liveFrame(frame);
      return;
    }
    this.ring.push(frame);
    while (this.ring.length > this.ringFrames) this.ring.shift();
  }

  /** 开麦：先拿走缓存。此间新帧暂存，避免和缓存前后颠倒 */
  beginForward(): Int16Array[] {
    this.holding = true;
    this.liveFrame = null;
    return this.ring.splice(0, this.ring.length);
  }

  /** 缓存发完后接上流式帧 */
  releaseForward(onFrame: (pcm: Int16Array) => void) {
    const extra = this.hold.splice(0, this.hold.length);
    this.holding = false;
    this.liveFrame = onFrame;
    for (const frame of extra) onFrame(frame);
  }

  /** 关麦：停发送，采集和 3 秒缓存继续 */
  endForward() {
    this.holding = false;
    this.liveFrame = null;
    this.hold = [];
  }

  private async syncToSystemMic() {
    if (this.stopped || this.swapping || !this.context) return;
    this.swapping = true;
    try {
      const next = await resolveSystemActiveMic();
      const onVirtual = isVirtualMicLabel(this.deviceLabel);
      const sameId = next.deviceId === this.activeDeviceId;
      const sameLabel = labelsLooselyMatch(next.label, this.deviceLabel);
      // 正停在虚拟麦上时强制切走；否则仅在系统默认变化时重开
      if (!onVirtual && (sameId || sameLabel)) return;
      if (onVirtual && isVirtualMicLabel(next.label) && (sameId || sameLabel)) return;
      const opened = await openMicStream();
      if (
        !onVirtual &&
        labelsLooselyMatch(opened.label, this.deviceLabel) &&
        opened.deviceId === this.activeDeviceId
      ) {
        opened.stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const old = this.stream;
      this.bindStream(opened.stream, opened.deviceId);
      old?.getTracks().forEach((t) => t.stop());
    } catch {
      /* 保持旧麦，下一轮再试 */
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
    this.liveFrame = null;
    this.ring = [];
    this.hold = [];
    this.holding = false;
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      await this.context?.close();
    } catch {
      /* ignore */
    }
    this.processor = null;
    this.source = null;
    this.dest = null;
    this.context = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.activeDeviceId = "";
    this.deviceLabel = "";
    return leftover;
  }
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]!));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const idx = Math.floor(i * ratio);
    const s = Math.max(-1, Math.min(1, input[idx]!));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 流式 ASR：与 mobile 同一条 Socket.IO `/voice` 通道（asr.start / audio / delta）。
 * 不用 fetch duplex，避免 Chromium 直接 Failed to fetch。
 */
export async function streamAsr(opts: {
  token: string;
  onPartial: (text: string) => void;
  onReady?: () => void;
}): Promise<{
  pushPcm: (pcm: Int16Array) => void;
  end: () => Promise<string>;
  abort: () => void;
}> {
  const token = portalAccessToken(opts.token) ?? opts.token;
  const socket = await ensureSharedVoiceSocket(token);

  let finalText = "";
  let closed = false;
  let resolveEnd!: (text: string) => void;
  let rejectEnd!: (error: Error) => void;
  const ended = new Promise<string>((resolve, reject) => {
    resolveEnd = resolve;
    rejectEnd = reject;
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

  const onReady = () => {
    opts.onReady?.();
    resolveReady();
  };
  const onDelta = (data: { text?: string }) => {
    const text = data.text ?? "";
    if (text) {
      finalText = text;
      opts.onPartial(text);
    }
  };
  const onDone = (data: { text?: string }) => {
    finalText = data.text ?? finalText;
    detach();
    resolveReady();
    resolveEnd(finalText);
  };
  const onError = (data: { message?: string }) => {
    const err = new Error(translate(data.message ?? "ASR failed"));
    detach();
    rejectReady(err);
    rejectEnd(err);
  };
  const detach = () => {
    socket.off("asr.ready", onReady);
    socket.off("asr.delta", onDelta);
    socket.off("asr.done", onDone);
    socket.off("asr.error", onError);
  };

  socket.on("asr.ready", onReady);
  socket.on("asr.delta", onDelta);
  socket.on("asr.done", onDone);
  socket.on("asr.error", onError);

  socket.emit("asr.start", { sample_rate: 16000 }, (ack?: { ok?: boolean; error?: string }) => {
    if (ack && ack.ok === false) {
      const err = new Error(translate(ack.error || "无法启动语音识别"));
      detach();
      rejectReady(err);
      rejectEnd(err);
    }
  });

  await Promise.race([
    ready,
    new Promise<void>((_, reject) => {
      window.setTimeout(() => reject(new Error("语音识别连接超时，请刷新后重试")), 12_000);
    }),
  ]);

  // 开房后会话已接通。未开麦时送静音，避免火山 8 秒无音频把会话掐掉。开麦后的第一帧真实声音停掉静音。
  const silentFrame = new Int16Array(3200);
  let micLive = false;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  const stopKeepalive = () => {
    if (!keepaliveTimer) return;
    window.clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  };
  const startKeepalive = () => {
    stopKeepalive();
    if (closed || micLive) return;
    keepaliveTimer = window.setInterval(() => {
      if (closed || micLive) return;
      socket.emit("asr.audio", { pcm_base64: int16ToBase64(silentFrame) });
    }, 200);
  };
  startKeepalive();

  return {
    pushPcm: (pcm) => {
      if (closed || !pcm.length) return;
      if (!micLive) {
        micLive = true;
        stopKeepalive();
      }
      socket.emit("asr.audio", { pcm_base64: int16ToBase64(pcm) });
    },
    noteMic: (open: boolean) => {
      micLive = open;
      if (open) stopKeepalive();
      else startKeepalive();
    },
    end: async () => {
      if (closed) return finalText;
      closed = true;
      stopKeepalive();
      socket.emit("asr.end", {});
      return Promise.race([
        ended,
        new Promise<string>((resolve) => {
          window.setTimeout(() => {
            detach();
            resolve(finalText);
          }, 8_000);
        }),
      ]);
    },
    abort: () => {
      closed = true;
      stopKeepalive();
      try {
        socket.emit("asr.abort", {});
      } catch {
        /* ignore */
      }
      detach();
      rejectReady(new Error("ASR aborted"));
      rejectEnd(new Error("ASR aborted"));
    },
  };
}

/** 流式播放 TTS（完整文本 → 音频分片）。 */
export async function speakTextStream(opts: {
  token: string;
  text: string;
}): Promise<void> {
  const token = portalAccessToken(opts.token) ?? opts.token;
  const text = opts.text.trim();
  if (!text) return;

  // MediaSource 不稳时回落整段 blob
  try {
    await speakViaMediaSource(token, text);
  } catch {
    await speakViaBlobFallback(token, text);
  }
}

async function speakViaMediaSource(token: string, text: string): Promise<void> {
  const mediaSource = new MediaSource();
  const audio = new Audio();
  await applySystemDefaultSink(audio);
  audio.src = URL.createObjectURL(mediaSource);
  const sourceOpen = new Promise<SourceBuffer>((resolve, reject) => {
    mediaSource.addEventListener("sourceopen", () => {
      try {
        resolve(mediaSource.addSourceBuffer("audio/mpeg"));
      } catch (error) {
        reject(error);
      }
    });
  });

  const playPromise = audio.play().catch(() => undefined);
  const res = await fetch(voiceUrl("/v1/ai/voice/tts/stream"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ApiError(res.status, translate(detail || `TTS 失败（${res.status}）`));
  }

  const sourceBuffer = await sourceOpen;
  const queue: Uint8Array[] = [];
  let appending = false;
  let ended = false;

  const pump = () => {
    if (appending || !queue.length || sourceBuffer.updating) return;
    appending = true;
    const next = queue.shift()!;
    const copy = new Uint8Array(next.byteLength);
    copy.set(next);
    sourceBuffer.appendBuffer(copy);
  };
  sourceBuffer.addEventListener("updateend", () => {
    appending = false;
    if (queue.length) pump();
    else if (ended && mediaSource.readyState === "open") {
      try {
        mediaSource.endOfStream();
      } catch {
        /* ignore */
      }
    }
  });

  let streamError: string | null = null;
  await consumeSse(res, {
    onEvent: (event, data) => {
      if (event === "audio") {
        const b64 = (data as { audio_base64?: string }).audio_base64;
        if (!b64) return;
        queue.push(base64ToBytes(b64));
        pump();
        return;
      }
      if (event === "done") {
        ended = true;
        if (!sourceBuffer.updating && !queue.length && mediaSource.readyState === "open") {
          try {
            mediaSource.endOfStream();
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (event === "error") {
        streamError = (data as { message?: string }).message ?? "TTS failed";
      }
    },
  });

  await playPromise;
  if (streamError) throw new ApiError(500, translate(streamError));
  await waitAudioEnded(audio);
  URL.revokeObjectURL(audio.src);
}

async function speakViaBlobFallback(token: string, text: string): Promise<void> {
  const chunks: Uint8Array[] = [];
  const res = await fetch(voiceUrl("/v1/ai/voice/tts/stream"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ApiError(res.status, translate(detail || `TTS 失败（${res.status}）`));
  }
  let streamError: string | null = null;
  await consumeSse(res, {
    onEvent: (event, data) => {
      if (event === "audio") {
        const b64 = (data as { audio_base64?: string }).audio_base64;
        if (b64) chunks.push(base64ToBytes(b64));
      } else if (event === "error") {
        streamError = (data as { message?: string }).message ?? "TTS failed";
      }
    },
  });
  if (streamError) throw new ApiError(500, translate(streamError));
  if (!chunks.length) return;
  const blob = new Blob(
    chunks.map((c) => {
      const copy = new Uint8Array(c.byteLength);
      copy.set(c);
      return copy;
    }),
    { type: "audio/mpeg" },
  );
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  await applySystemDefaultSink(audio);
  await audio.play().catch(() => undefined);
  await waitAudioEnded(audio);
  URL.revokeObjectURL(url);
}

/**
 * 随 LLM reply delta 增量送入双向 TTS。
 * delta 为累计全文时，只发送新增后缀。
 */
export async function createStreamingSpeaker(opts: {
  token: string;
}): Promise<{
  pushCumulativeText: (fullText: string) => void;
  finish: () => Promise<void>;
  abort: () => void;
}> {
  const token = portalAccessToken(opts.token) ?? opts.token;
  let spoken = "";
  let streamError: string | null = null;
  let resolveDone!: () => void;
  let rejectDone!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const encoder = new TextEncoder();
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  const ndjsonBody = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      controller.enqueue(encoder.encode(JSON.stringify({ type: "start" }) + "\n"));
    },
  });
  const pushLine = (obj: unknown) => {
    streamController?.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
  };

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
      await applySystemDefaultSink(audio);
      await audio.play();
      await waitAudioEnded(audio);
    } catch {
      /* ignore playback errors */
    } finally {
      URL.revokeObjectURL(url);
      playBusy = false;
      if (playQueue.length) void playNext();
    }
  };

  const resPromise = fetch(voiceUrl("/v1/ai/voice/tts/bidirection"), {
    method: "POST",
    headers: authHeaders(token),
    body: ndjsonBody,
    // @ts-expect-error duplex required for request streaming
    duplex: "half",
  });

  void (async () => {
    try {
      const res = await resPromise;
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new ApiError(res.status, translate(text || `TTS 失败（${res.status}）`));
      }
      await consumeSse(res, {
        onEvent: (event, data) => {
          if (event === "audio") {
            const b64 = (data as { audio_base64?: string }).audio_base64;
            if (b64) {
              playQueue.push(base64ToBytes(b64));
              void playNext();
            }
            return;
          }
          if (event === "done") {
            streamFinished = true;
            resolveDone();
            return;
          }
          if (event === "error") {
            streamError = (data as { message?: string }).message ?? "TTS failed";
            rejectDone(new Error(translate(streamError)));
          }
        },
      });
      if (streamError) rejectDone(new Error(translate(streamError)));
      else resolveDone();
    } catch (error) {
      rejectDone(error instanceof Error ? error : new Error("TTS failed"));
    }
  })();

  return {
    pushCumulativeText: (fullText) => {
      const next = fullText.trim();
      if (!next) return;
      if (next.startsWith(spoken)) {
        const suffix = next.slice(spoken.length);
        if (!suffix) return;
        pushLine({ type: "text", text: suffix });
        spoken = next;
        return;
      }
      // 无法对齐时送剩余部分，避免重复朗读已说过的前缀
      pushLine({ type: "text", text: next });
      spoken = next;
    },
    finish: async () => {
      pushLine({ type: "end" });
      try {
        streamController?.close();
      } catch {
        /* ignore */
      }
      await done;
      // 等播放队列排空
      while (playBusy || playQueue.length) {
        await new Promise((r) => window.setTimeout(r, 80));
        if (!streamFinished && !playBusy && !playQueue.length) break;
      }
    },
    abort: () => {
      try {
        streamController?.error(new Error("aborted"));
      } catch {
        /* ignore */
      }
      rejectDone(new Error("TTS aborted"));
    },
  };
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function waitAudioEnded(audio: HTMLAudioElement): Promise<void> {
  return new Promise((resolve) => {
    if (audio.ended) {
      resolve();
      return;
    }
    audio.addEventListener("ended", () => resolve(), { once: true });
    window.setTimeout(() => resolve(), 120_000);
  });
}
