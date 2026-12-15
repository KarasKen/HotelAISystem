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

/** 上游 ASR 报错转中文：45000081=开麦后没持续收到音频（多半采到虚拟麦静音） */
function friendlyAsrError(raw: string): string {
  if (/45000081/.test(raw)) {
    return "语音识别等包超时：开麦后没有持续收到麦克风数据（常见于虚拟麦无声）。请改用系统默认实体麦后重开麦";
  }
  return raw || "语音识别失败";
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

const MIC_AUDIO_BASE: MediaTrackConstraints = {
  channelCount: { ideal: 1 },
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/**
 * 开房后可调用：若浏览器已永久授权则静默就绪，不再弹窗。
 * 未授权时不主动弹窗，留给用户点「开麦」（有手势）时一次性申请。
 */
export async function primeMicrophoneAccess(): Promise<"granted" | "prompt" | "denied" | "unknown"> {
  if (!canUseBrowserVoice()) return "unknown";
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
 * 解析「此刻系统应生效」的输入麦（需已有麦克风授权才能读到 label）：
 * 1) 读 browser 的 default 条目 label（会随 Windows 默认输入变化）
 * 2) 只要存在非虚拟实体麦，就永远返回实体麦的真实 deviceId（绝不返回 "default"/
 *    "communications"——它们可能被 Chrome 路由到记忆里的 Oculus，导致采到静音）
 * 3) default 落在虚拟麦（或读不到名）时，按 Realtek/麦克风 打分选最佳实体麦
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
    // 名字对不上具体设备，但确实有实体麦：退而选最佳实体麦，仍不走 "default"
    if (bestPhysical) {
      return { deviceId: bestPhysical.deviceId, label: bestPhysical.label || defaultName };
    }
    return { deviceId: "default", label: defaultName };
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
    label: stripDefaultPrefix(fallback.label || "") || "麦克风",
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

/** 播放跟系统默认输出（支持 setSinkId 时）；系统改扬声器后下一句起生效 */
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

export class PcmMicStreamer {
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private stream: MediaStream | null = null;
  private pending = new Int16Array(0);
  private readonly frameSamples = 3200;
  private activeDeviceId = "";
  private onLevel: ((level01: number) => void) | null = null;
  /** 未开麦时留下的帧，约 3 秒（15×200ms） */
  private ring: Int16Array[] = [];
  private hold: Int16Array[] = [];
  private holding = false;
  private liveFrame: ((pcm: Int16Array) => void) | null = null;
  private readonly ringFrames = 15;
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
    onFrame?: ((pcm: Int16Array) => void) | null,
    onLevel?: (level01: number) => void,
    onDevice?: (label: string) => void,
  ): Promise<void> {
    if (!canUseBrowserVoice()) throw new Error("当前环境不支持麦克风流式采集");
    this.stopped = false;
    this.liveFrame = onFrame ?? null;
    this.onLevel = onLevel ?? null;
    this.onDevice = onDevice ?? null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error("当前浏览器不支持音频采集");
    const context = new AudioCtx();
    this.context = context;
    const resumePromise = context.resume().catch(() => undefined);

    let opened: { stream: MediaStream; deviceId: string; label: string };
    try {
      // 单次 getUserMedia（ideal default），已授权时不再弹选麦窗
      opened = await openMicStream();
    } catch (error) {
      await context.close().catch(() => undefined);
      this.context = null;
      this.stopped = true;
      throw error;
    }
    this.stream = opened.stream;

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
      throw new Error("音频上下文未能启动，请再点一次「开麦」");
    }

    this.dest = context.createMediaStreamDestination();
    this.bindStream(this.stream, opened.deviceId);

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
        this.noteFrame(copy);
        offset += this.frameSamples;
      }
      this.pending = merged.subarray(offset);
    };
    // 接到 MediaStreamDestination，避免 gain=0 被 Chrome 优化掉采音回调
    this.source.connect(processor);
    processor.connect(this.dest);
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

  /** 开麦：先拿走约 3 秒缓存。此间新帧暂存，避免和缓存前后颠倒 */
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

  /** 关麦：停发送，采集和缓存继续 */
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
    this.liveFrame = null;
    this.ring = [];
    this.hold = [];
    this.holding = false;
    this.onLevel = null;
    this.onDevice = null;
    return leftover;
  }
}


export type PreparedAsrSession = {
  /** 麦克风 PCM。识别会话在开房时已经接通，这里只推真实声音 */
  pushPcm: (pcm: Int16Array) => void;
  /** true=开麦采样；false=关麦。不重新建立识别会话 */
  setAcceptingMic: (on: boolean) => void;
  close: () => void;
};

const PCM_FRAME_SAMPLES = 3200; // 200ms @ 16kHz（官方最优分包）
/** 上游还没就绪时先留下的帧。约 16s，接通后整段补发，不再按 2s 丢掉开头 */
const UNSENT_CAP = 80;
const SPEECH_RMS = 450;
const END_SILENCE_FRAMES = 6; // ~1.2s，略拉长减少尾音再切一句
/** 一句发出后的冷却：忽略尾包单字/标点再触发的自动发送 */
const UTTERANCE_COOLDOWN_MS = 1400;

/** 尾包常见「。」「嗯」单字或纯标点，不应当成新一句去打断上一轮 */
function isTrivialUtterance(text: string): boolean {
  const t = text.replace(/\s+/g, "").trim();
  if (!t) return true;
  if (t.length <= 1) return true;
  if (/^[\p{P}\p{S}]+$/u.test(t)) return true;
  return false;
}

/**
 * 开房即拉起火山识别会话，未开麦时用静音帧保活。
 * 开麦只开始推真实声音，不再在按钮里 asr.start。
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
  /** buffering=只本地缓；arming=正在 asr.start；streaming=已推上游 */
  let phase: "buffering" | "arming" | "streaming" = "buffering";
  let lastEmittedUtterance = "";
  let consumedText = "";
  let speechSeen = false;
  let silenceFrames = 0;
  let emitCooldownUntil = 0;
  let armLockUntil = 0;
  const ring: Int16Array[] = [];
  let upstreamReady = false;
  let armingPromise: Promise<void> | null = null;

  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  let readySettled = false;

  const resetReadyGate = () => {
    readySettled = false;
    return new Promise<void>((resolve, reject) => {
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
  };

  let ready = resetReadyGate();

  const frameRms = (pcm: Int16Array) => {
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i]! * pcm[i]!;
    return Math.sqrt(sum / Math.max(1, pcm.length));
  };

  const pushRing = (pcm: Int16Array) => {
    const copy = new Int16Array(pcm.length);
    copy.set(pcm);
    ring.push(copy);
    while (ring.length > UNSENT_CAP) ring.shift();
  };

  const sendPcmUpstream = (pcm: Int16Array) => {
    if (!pcm.length || closed || !upstreamReady) return;
    socket.emit("asr.audio", { pcm_base64: int16ToBase64(pcm) });
  };

  const SILENCE_KEEPALIVE_MS = 200;
  const silentFrame = new Int16Array(PCM_FRAME_SAMPLES);
  let micAudioLive = false;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  const stopKeepalive = () => {
    if (!keepaliveTimer) return;
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  };
  const startKeepalive = () => {
    stopKeepalive();
    if (closed || micAudioLive) return;
    keepaliveTimer = setInterval(() => {
      if (closed || micAudioLive || !upstreamReady) return;
      socket.emit("asr.audio", { pcm_base64: int16ToBase64(silentFrame) });
    }, SILENCE_KEEPALIVE_MS);
  };

  const flushRingUpstream = () => {
    const frames = ring.splice(0, ring.length);
    for (const frame of frames) sendPcmUpstream(frame);
  };

  const armAndFlush = async () => {
    try {
      await ensureUpstream();
      if (closed) return;
      flushRingUpstream();
      phase = "streaming";
      if (!micAudioLive) startKeepalive();
    } catch (error) {
      phase = "buffering";
      upstreamReady = false;
      if (!closed) {
        opts.onLost?.(error instanceof Error ? error : new Error("无法启动语音识别"));
      }
    }
  };

  const beginArm = () => {
    if (closed) return;
    if (phase === "streaming" && upstreamReady) return;
    if (armingPromise || phase === "arming") return;
    phase = "arming";
    void armAndFlush();
  };

  const stopUpstreamSession = () => {
    upstreamReady = false;
    try {
      socket.emit("asr.abort", {});
    } catch {
      /* ignore */
    }
  };

  const ensureUpstream = async () => {
    if (closed) throw new Error("识别会话已关闭");
    if (upstreamReady) return;
    if (armingPromise) {
      await armingPromise;
      return;
    }
    armingPromise = (async () => {
      stopUpstreamSession();
      ready = resetReadyGate();
      finalText = "";
      consumedText = "";
      lastEmittedUtterance = "";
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
      if (closed) throw new Error("识别会话已关闭");
      upstreamReady = true;
    })();
    try {
      await armingPromise;
    } finally {
      armingPromise = null;
    }
  };

  const emitUtterance = (raw: string) => {
    if (!acceptingMic) return;
    let text = raw.trim();
    if (!text) return;
    if (consumedText && text.startsWith(consumedText)) {
      text = text.slice(consumedText.length).trim();
    }
    if (!text || text === lastEmittedUtterance) return;
    if (isTrivialUtterance(text)) return;
    if (Date.now() < emitCooldownUntil) return;
    lastEmittedUtterance = text;
    consumedText = (finalText || raw).trim();
    emitCooldownUntil = Date.now() + UTTERANCE_COOLDOWN_MS;
    armLockUntil = Date.now() + UTTERANCE_COOLDOWN_MS;
    opts.onUtterance?.(text);
    speechSeen = false;
    silenceFrames = 0;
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
    upstreamReady = false;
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
      if (acceptingMic && phase === "streaming") {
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
  const onDone = (data?: { text?: string }) => {
    upstreamReady = false;
    if (data?.text?.trim()) finalText = data.text.trim();
    // 上游一包结束时常只给 done、不给 definite；这里必须落成一句，否则只转写不发送
    if (acceptingMic && (phase === "streaming" || phase === "arming") && finalText.trim()) {
      emitUtterance(finalText);
    }
    if (phase === "streaming" || phase === "arming") {
      phase = "buffering";
    }
    // 会话被上游关掉时马上重连，开麦期间的声音留在队列里，不再空等
    beginArm();
  };
  const onError = (data: { message?: string }) => {
    const err = new Error(friendlyAsrError(data.message ?? ""));
    upstreamReady = false;
    if (!readySettled) {
      rejectReady(err);
      return;
    }
    if (acceptingMic && phase !== "buffering") {
      phase = "buffering";
      opts.onLost?.(err);
    }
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

  // 开房返回前识别会话已经 ready。没开麦时静音保活，避免 8 秒无音频被火山掐断。
  await ensureUpstream();
  if (closed) throw new Error("语音识别未能就绪");
  phase = "streaming";
  startKeepalive();

  return {
    pushPcm: (pcm) => {
      if (!pcm.length || closed || !acceptingMic) return;
      if (!micAudioLive) {
        micAudioLive = true;
        stopKeepalive();
      }
      const rms = frameRms(pcm);
      const isSpeech = rms >= SPEECH_RMS;

      if (phase !== "streaming" || !upstreamReady) {
        pushRing(pcm);
        beginArm();
        return;
      }

      sendPcmUpstream(pcm);
      if (isSpeech) {
        speechSeen = true;
        silenceFrames = 0;
      } else if (speechSeen) {
        silenceFrames += 1;
        if (silenceFrames >= END_SILENCE_FRAMES) {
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
      micAudioLive = false;
      if (!on) opts.onPartial("");
      if (!closed) startKeepalive();
    },
    close: () => {
      if (closed) return;
      closed = true;
      acceptingMic = false;
      stopKeepalive();
      stopUpstreamSession();
      detachAsrHandlers();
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
  await applySystemDefaultSink(audio);
  await audio.play().catch(() => undefined);
  await new Promise<void>((resolve) => {
    audio.addEventListener("ended", () => resolve(), { once: true });
    setTimeout(() => resolve(), 120_000);
  });
  URL.revokeObjectURL(url);
}

function concatUint8(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * 连续播放流式 MP3：优先 MediaSource 无缝拼接。
 * 旧实现「每片 new Audio()」会在片缝产生卡顿/颤抖。
 */
function createMp3StreamPlayer(): {
  push: (bytes: Uint8Array) => void;
  end: () => Promise<void>;
  abort: () => void;
} {
  const canMse =
    typeof MediaSource !== "undefined" &&
    typeof MediaSource.isTypeSupported === "function" &&
    MediaSource.isTypeSupported("audio/mpeg");

  if (!canMse) {
    const pending: Uint8Array[] = [];
    let coalesced: Uint8Array[] = [];
    let coalescedBytes = 0;
    let playBusy = false;
    let finished = false;
    const MIN_BYTES = 16_384;

    const playNext = async () => {
      if (playBusy) return;
      const next = pending.shift();
      if (!next) return;
      playBusy = true;
      const url = URL.createObjectURL(new Blob([next], { type: "audio/mpeg" }));
      const audio = new Audio(url);
      try {
        await applySystemDefaultSink(audio);
        await audio.play();
        await new Promise<void>((resolve) => {
          audio.addEventListener("ended", () => resolve(), { once: true });
          setTimeout(() => resolve(), 60_000);
        });
      } catch {
        /* ignore */
      } finally {
        URL.revokeObjectURL(url);
        playBusy = false;
        if (pending.length) void playNext();
      }
    };

    const flushCoalesce = (force: boolean) => {
      if (!coalescedBytes) return;
      if (!force && coalescedBytes < MIN_BYTES) return;
      pending.push(concatUint8(coalesced));
      coalesced = [];
      coalescedBytes = 0;
      void playNext();
    };

    return {
      push: (bytes) => {
        if (!bytes.length || finished) return;
        coalesced.push(bytes);
        coalescedBytes += bytes.byteLength;
        flushCoalesce(false);
      },
      end: async () => {
        finished = true;
        flushCoalesce(true);
        while (playBusy || pending.length) {
          await new Promise((r) => setTimeout(r, 60));
        }
      },
      abort: () => {
        finished = true;
        pending.length = 0;
        coalesced = [];
        coalescedBytes = 0;
      },
    };
  }

  const mediaSource = new MediaSource();
  const audio = new Audio();
  void applySystemDefaultSink(audio);
  const objectUrl = URL.createObjectURL(mediaSource);
  audio.src = objectUrl;
  audio.preload = "auto";

  let sourceBuffer: SourceBuffer | null = null;
  const queue: Uint8Array[] = [];
  let closed = false;
  let endRequested = false;
  let resolveEnded: (() => void) | null = null;
  const endedPromise = new Promise<void>((resolve) => {
    resolveEnded = resolve;
  });

  const tryEndOfStream = () => {
    if (!endRequested || !sourceBuffer || sourceBuffer.updating || queue.length) return;
    if (mediaSource.readyState === "open") {
      try {
        mediaSource.endOfStream();
      } catch {
        /* ignore */
      }
    }
  };

  const pump = () => {
    if (closed || !sourceBuffer || sourceBuffer.updating || !queue.length) {
      tryEndOfStream();
      return;
    }
    const chunk = queue.shift()!;
    try {
      sourceBuffer.appendBuffer(chunk);
    } catch {
      // 偶发 QuotaExceeded：丢掉最旧缓冲再试
      try {
        if (sourceBuffer.buffered.length) {
          const start = sourceBuffer.buffered.start(0);
          const end = Math.min(start + 2, sourceBuffer.buffered.end(0) - 0.1);
          if (end > start) sourceBuffer.remove(start, end);
        }
      } catch {
        /* ignore */
      }
      queue.unshift(chunk);
    }
  };

  mediaSource.addEventListener("sourceopen", () => {
    try {
      sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
      sourceBuffer.mode = "sequence";
      sourceBuffer.addEventListener("updateend", () => {
        pump();
        tryEndOfStream();
      });
      pump();
    } catch {
      closed = true;
      resolveEnded?.();
    }
  });

  audio.addEventListener("ended", () => resolveEnded?.(), { once: true });

  const ensurePlaying = () => {
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    }
  };

  return {
    push: (bytes) => {
      if (!bytes.length || closed) return;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      queue.push(copy);
      pump();
      ensurePlaying();
    },
    end: async () => {
      endRequested = true;
      tryEndOfStream();
      // 等播完或超时
      await Promise.race([
        endedPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 120_000)),
      ]);
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        /* ignore */
      }
    },
    abort: () => {
      closed = true;
      endRequested = true;
      queue.length = 0;
      try {
        audio.pause();
      } catch {
        /* ignore */
      }
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        /* ignore */
      }
      resolveEnded?.();
    },
  };
}

/** 按标点/长度攒句再送 TTS，避免逐字合成导致韵律发颤 */
function flushableTtsSuffix(pending: string): { flush: string; rest: string } {
  const text = pending;
  if (!text) return { flush: "", rest: "" };
  const punct = /[。！？；!?;\n]/g;
  let last = -1;
  let m: RegExpExecArray | null;
  while ((m = punct.exec(text))) last = m.index;
  if (last >= 0) {
    return { flush: text.slice(0, last + 1), rest: text.slice(last + 1) };
  }
  if (text.length >= 28) {
    return { flush: text, rest: "" };
  }
  return { flush: "", rest: text };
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
  let pendingText = "";
  const player = createMp3StreamPlayer();

  let socket: Socket;
  try {
    socket = await ensureSharedVoiceSocket(opts.token);
  } catch {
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
        player.abort();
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
    player.push(base64ToBytes(data.audio_base64));
  };
  const onDone = () => {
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

  const emitTtsText = (text: string) => {
    const piece = text.trim();
    if (!piece) return;
    socket.emit("tts.text", { text: piece });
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
    player.abort();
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
      let suffix = "";
      if (next.startsWith(spoken)) {
        suffix = next.slice(spoken.length);
      } else {
        suffix = next;
        pendingText = "";
      }
      spoken = next;
      if (!suffix) return;
      pendingText += suffix;
      const { flush, rest } = flushableTtsSuffix(pendingText);
      pendingText = rest;
      if (flush) emitTtsText(flush);
    },
    finish: async () => {
      if (pendingText.trim()) {
        emitTtsText(pendingText);
        pendingText = "";
      }
      socket.emit("tts.end", {});
      setTimeout(() => resolveDone(), 8_000);
      await done.catch(() => undefined);
      await player.end().catch(() => undefined);
      detachTts();
    },
    abort: () => {
      pendingText = "";
      socket.emit("tts.abort", {});
      player.abort();
      rejectDone(new Error("TTS aborted"));
      detachTts();
    },
  };
}

export { canUseBrowserVoice };
