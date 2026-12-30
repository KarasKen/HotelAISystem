/**
 * 对客语音引擎（全端共用）：Socket.IO `/voice` 真流式 ASR/TTS。
 * - 原生 App / Expo Web 都走 WebSocket，不依赖 fetch duplex
 * - TTS 边收 LLM delta 边播，保证 AI 第一时间开口
 */

import { io, type Socket } from "socket.io-client";
import { getLocale, t } from "../i18n";
import { DUPLEX_FRAME_SAMPLES } from "./duplexGate";
import { getVoiceEnv } from "./env";
import { getNativeVoice } from "./native";

function voiceSocketOrigin(): string {
  return getVoiceEnv().socketOrigin();
}

/** 当前环境能不能采音和播报：原生 App 看有没有接上系统能力，其余看浏览器接口 */
function canUseBrowserVoice(): boolean {
  if (getNativeVoice()) return true;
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
    return t("浏览器未授权麦克风：请点地址栏锁头允许麦克风后重试");
  }
  if (/NotFoundError|DevicesNotFound/i.test(message) || name === "NotFoundError") {
    return t("未检测到麦克风设备");
  }
  if (/NotReadableError|TrackStartError/i.test(message) || name === "NotReadableError") {
    return t("麦克风被其他程序占用，请关闭后重试");
  }
  return message || t("无法开启麦克风");
}

/** 上游 ASR 报错转中文：45000081=开麦后没持续收到音频（多半采到虚拟麦静音） */
function friendlyAsrError(raw: string): string {
  if (/45000081/.test(raw)) {
    return t(
      "语音识别等包超时：开麦后没有持续收到麦克风数据（常见于虚拟麦无声）。请改用系统默认实体麦后重开麦",
    );
  }
  return raw || t("语音识别失败");
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function int16ToBase64(pcm: Int16Array): string {
  return bytesToBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
}

function bytesToBase64(bytes: Uint8Array): string {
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
/**
 * 播放代际。打断和新一轮开播各加一次。
 * 晚到的 TTS 包世代对不上就丢掉，不等服务端确认取消。
 */
let ttsEpoch = 0;

function advanceTtsEpoch(): number {
  ttsEpoch += 1;
  return ttsEpoch;
}

function ttsEpochCurrent(): number {
  return ttsEpoch;
}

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
    const timer = setTimeout(() => reject(new Error(t("语音通道连接超时"))), 8_000);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("connect_error", (error) => {
      clearTimeout(timer);
      const msg = error instanceof Error ? error.message : "";
      // 传输层自己的报错（websocket error、timeout）是英文原文，换成人能看懂的话
      reject(
        new Error(
          /unauthorized/i.test(msg)
            ? t("语音通道鉴权失败，请重新登录")
            : t("无法连接到服务器，请检查网络后重试"),
        ),
      );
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
// i18n-ignore 设备名匹配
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
  if (/microphone|麦克风/i.test(name)) return 40; // i18n-ignore 设备名匹配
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
  const native = getNativeVoice();
  if (native) return native.micPermission().catch(() => "unknown" as const);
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
    return { deviceId: bestPhysical.deviceId, label: bestPhysical.label || t("麦克风") };
  }

  // 实在没有任何实体麦 → 用任意可用项兜底（可能是虚拟麦）
  const fallback = defaultEntry ?? physical[0] ?? inputs[0];
  if (!fallback?.deviceId) throw new Error(t("未检测到可用麦克风"));
  return {
    deviceId: fallback.deviceId,
    label: stripDefaultPrefix(fallback.label || "") || t("麦克风"),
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
    return { stream, deviceId, label: track?.label?.trim() || t("麦克风") };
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
  const label = track?.label?.trim() || t("麦克风");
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
  private gatePending = new Int16Array(0);
  private readonly frameSamples = 3200;
  private activeDeviceId = "";
  private onLevel: ((level01: number) => void) | null = null;
  /** 32ms 帧，供播放期打断门控。和 200ms 识别包分开走 */
  private onGateFrame: ((pcm: Int16Array) => void) | null = null;
  /** 未开麦时留下的帧，约 0.5 秒（3×200ms）。只够盖住按开麦到开口的反应延迟 */
  private ring: Int16Array[] = [];
  private hold: Int16Array[] = [];
  private holding = false;
  private liveFrame: ((pcm: Int16Array) => void) | null = null;
  private readonly ringFrames = 3;
  private onDevice: ((label: string) => void) | null = null;
  private followTimer: ReturnType<typeof setInterval> | null = null;
  private swapping = false;
  private stopped = true;
  /** 正在用原生采音（没有 AudioContext） */
  private nativeOn = false;
  private readonly onDeviceChange = () => {
    void this.syncToSystemMic();
  };
  /** 浏览器实际选中的输入设备名 */
  deviceLabel = "";

  async start(
    onFrame?: ((pcm: Int16Array) => void) | null,
    onLevel?: (level01: number) => void,
    onDevice?: (label: string) => void,
    onGateFrame?: (pcm: Int16Array) => void,
  ): Promise<void> {
    if (!canUseBrowserVoice()) throw new Error(t("当前环境不支持麦克风流式采集"));
    this.stopped = false;
    this.liveFrame = onFrame ?? null;
    this.onLevel = onLevel ?? null;
    this.onDevice = onDevice ?? null;
    this.onGateFrame = onGateFrame ?? null;

    const native = getNativeVoice();
    if (native) {
      try {
        if (!(await native.requestMicPermission())) {
          throw new Error(t("没有麦克风权限：请在系统设置里允许本应用使用麦克风"));
        }
        await native.startPcm((pcmBase64) => {
          if (this.stopped) return;
          const bytes = base64ToBytes(pcmBase64);
          this.acceptPcm16k(new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1));
        });
      } catch (error) {
        this.stopped = true;
        throw error;
      }
      this.nativeOn = true;
      this.deviceLabel = t("本机麦克风");
      this.onDevice?.(this.deviceLabel);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error(t("当前浏览器不支持音频采集"));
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
      throw new Error(t("音频上下文未能启动，请再点一次麦克风图标"));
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
    const label = track?.label?.trim() || t("麦克风");
    if (track && track.readyState !== "live") {
      stream.getTracks().forEach((tr) => tr.stop());
      throw new Error(t("麦克风轨道未激活（{label}）", { label }));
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
      this.acceptPcm16k(downsampleTo16k(input, this.context!.sampleRate));
    };
    // 接到 MediaStreamDestination，避免 gain=0 被 Chrome 优化掉采音回调
    this.source.connect(processor);
    processor.connect(this.dest);
  }

  get capturing(): boolean {
    return !this.stopped && (this.nativeOn || Boolean(this.context));
  }

  /** 开麦后正在把帧交给识别。关麦后应为 false，采集器本身可以继续预热 */
  get forwarding(): boolean {
    return this.holding || this.liveFrame != null;
  }

  /** 浏览器和原生采音都汇到这里：报音量、喂打断门控、切成 200ms 识别包 */
  private acceptPcm16k(pcm: Int16Array) {
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) {
      const v = Math.abs(pcm[i]!) / 0x8000;
      if (v > peak) peak = v;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / Math.max(1, pcm.length));
    this.onLevel?.(Math.min(1, Math.max(peak * 1.8, rms * 3)));

    this.emitGateFrames(pcm);
    const merged = new Int16Array(this.pending.length + pcm.length);
    merged.set(this.pending, 0);
    merged.set(pcm, this.pending.length);
    let offset = 0;
    while (offset + this.frameSamples <= merged.length) {
      const copy = new Int16Array(this.frameSamples);
      copy.set(merged.subarray(offset, offset + this.frameSamples));
      this.noteFrame(copy);
      offset += this.frameSamples;
    }
    this.pending = merged.slice(offset);
  }

  /** 16 kHz 流上每 512 点回调一次，供打断门控，不替代识别用的 200ms 包 */
  private emitGateFrames(resampled: Int16Array) {
    if (!this.onGateFrame || !resampled.length) return;
    const merged = new Int16Array(this.gatePending.length + resampled.length);
    merged.set(this.gatePending, 0);
    merged.set(resampled, this.gatePending.length);
    let offset = 0;
    while (offset + DUPLEX_FRAME_SAMPLES <= merged.length) {
      const slice = new Int16Array(DUPLEX_FRAME_SAMPLES);
      slice.set(merged.subarray(offset, offset + DUPLEX_FRAME_SAMPLES));
      this.onGateFrame(slice);
      offset += DUPLEX_FRAME_SAMPLES;
    }
    const rest = new Int16Array(merged.length - offset);
    if (rest.length) rest.set(merged.subarray(offset));
    this.gatePending = rest;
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

  /** 开麦：先拿走约 0.5 秒缓存。此间新帧暂存，避免和缓存前后颠倒 */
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

  /** 关麦：停发送，并清掉所有未发出去的 PCM，避免下次开麦把关麦期间的话灌进识别 */
  endForward() {
    this.holding = false;
    this.liveFrame = null;
    this.hold = [];
    this.ring = [];
    this.pending = new Int16Array(0);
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
    if (this.nativeOn) {
      this.nativeOn = false;
      await getNativeVoice()?.stopPcm().catch(() => undefined);
    }
    try {
      navigator.mediaDevices?.removeEventListener?.("devicechange", this.onDeviceChange);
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
    this.gatePending = new Int16Array(0);
    this.onLevel = null;
    this.onGateFrame = null;
    this.onDevice = null;
    return leftover;
  }
}


export type PreparedAsrSession = {
  /** 麦克风 PCM。识别会话在开房时已经接通，这里只推真实声音 */
  pushPcm: (pcm: Int16Array) => void;
  /** true=开麦采样；false=关麦。不重新建立识别会话 */
  setAcceptingMic: (on: boolean) => void;
  /** 当前识别会话是否在收麦克风 PCM */
  isAcceptingMic: () => boolean;
  /** 当前这一段还在说话。一句话识别要等停顿才出字，关麦倒计时要看这个。 */
  isHearingSpeech: () => boolean;
  close: () => void;
};

const PCM_FRAME_SAMPLES = 3200; // 200ms @ 16kHz（官方最优分包）
/** 上游还没就绪时先留下的帧。约 16s，接通后整段补发，不再按 2s 丢掉开头 */
const UNSENT_CAP = 80;
const SPEECH_RMS = 450;
const END_SILENCE_FRAMES = 6; // ~1.2s，略拉长减少尾音再切一句

/** 尾包常见「。」「嗯」单字或纯标点，不应当成新一句去打断上一轮 */
function isTrivialUtterance(text: string): boolean {
  const t = text.replace(/\s+/g, "").trim();
  if (!t) return true;
  if (t.length <= 1) return true;
  if (/^[\p{P}\p{S}]+$/u.test(t)) return true;
  return false;
}

/** 剥掉上一轮已丢掉的前缀。标点差一点也算同一句，避免旧句粘在新句前面。 */
function stripDiscardedPrefix(text: string, discarded: string): string {
  const raw = text.trim();
  const base = discarded.trim();
  if (!raw || !base) return raw;
  if (raw.startsWith(base)) return raw.slice(base.length).trim();
  const punct = /[，。！？、,.!?\s]/;
  const norm = (s: string) => s.replace(new RegExp(punct.source, "g"), "");
  const nb = norm(base);
  const nr = norm(raw);
  if (!nb || !nr.startsWith(nb)) return raw;
  let i = 0;
  let seen = 0;
  while (i < raw.length && seen < nb.length) {
    if (!punct.test(raw[i] ?? "")) seen += 1;
    i += 1;
  }
  return raw.slice(i).trim();
}

/**
 * 开房即拉起火山识别会话，未开麦时用静音帧保活。
 * 开麦只开始推真实声音，不再在按钮里 asr.start。
 */
export async function prepareAsrSession(opts: {
  token: string;
  onPartial: (text: string) => void;
  onUtterance?: (text: string, language?: string) => void;
  /** 采集到达到开口阈值的声音。一句话识别此时还没出字。 */
  onSpeech?: () => void;
  /** 对客 AI 打开多语种一句话识别，说完一句再出字并带语种 */
  multilingual?: boolean;
  /** 会话意外断开（可在外部自动重连） */
  onLost?: (error: Error) => void;
}): Promise<PreparedAsrSession> {
  if (!canUseBrowserVoice()) throw new Error(t("当前环境不支持流式语音输入"));
  const socket = await ensureSharedVoiceSocket(opts.token);

  let finalText = "";
  let closed = false;
  let acceptingMic = false;
  /** buffering=只本地缓；arming=正在 asr.start；streaming=已推上游 */
  let phase: "buffering" | "arming" | "streaming" = "buffering";
  let lastEmittedUtterance = "";
  let lastLanguage = "";
  const multilingual = opts.multilingual === true;
  /** 已经处理过的识别前缀：发给过大模型，或确认本轮已收尾。重连不清。 */
  let consumedText = "";
  /** 关麦后仍等这一轮识别结果，出字交给上层发送，避免堆到下一次开麦 */
  let awaitingCloseResult = false;
  let speechSeen = false;
  let silenceFrames = 0;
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
        opts.onLost?.(error instanceof Error ? error : new Error(t("无法启动语音识别")));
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
    if (closed) throw new Error(t("识别会话已关闭"));
    if (upstreamReady) return;
    if (armingPromise) {
      await armingPromise;
      return;
    }
    armingPromise = (async () => {
      stopUpstreamSession();
      ready = resetReadyGate();
      finalText = "";
      lastEmittedUtterance = "";
      lastLanguage = "";
      // consumedText 是「上一轮已丢掉、不能再发给大模型」的前缀。
      // 重连不能清掉它，否则火山把旧句加新句一起返回时会整段送出去。
      socket.emit("asr.start", { sample_rate: 16000, multilingual }, (ack?: { ok?: boolean; error?: string }) => {
        if (ack && ack.ok === false) {
          rejectReady(new Error(ack.error || t("无法启动语音识别")));
        }
      });
      await Promise.race([
        ready,
        new Promise<void>((_, reject) => {
          setTimeout(() => reject(new Error(t("语音识别连接超时，请重试"))), 10_000);
        }),
      ]);
      if (closed) throw new Error(t("识别会话已关闭"));
      upstreamReady = true;
    })();
    try {
      await armingPromise;
    } finally {
      armingPromise = null;
    }
  };

  const emitUtterance = (raw: string) => {
    // 开麦中，或关麦后仍在等这一轮结果：都要把字交给上层发送
    if (!acceptingMic && !awaitingCloseResult) return;
    let text = stripDiscardedPrefix(raw, consumedText);
    if (!text || text === lastEmittedUtterance) return;
    if (isTrivialUtterance(text)) return;
    lastEmittedUtterance = text;
    consumedText = (finalText || raw).trim();
    awaitingCloseResult = false;
    opts.onUtterance?.(text, lastLanguage || undefined);
    lastLanguage = "";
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

  /** 开麦前：当前识别到的字都当作上一轮的，下次只认这之后的新字 */
  const discardRecognizedText = () => {
    if (finalText.trim()) consumedText = finalText.trim();
    lastEmittedUtterance = "";
    awaitingCloseResult = false;
    opts.onPartial("");
  };

  const finishOpenUtterance = () => {
    if (!multilingual) {
      emitUtterance(finalText);
      return;
    }
    // 一句话识别要收到最后一包才出字和语种
    if (phase === "streaming" && upstreamReady) {
      upstreamReady = false;
      phase = "buffering";
      try {
        socket.emit("asr.end", {});
      } catch {
        /* ignore */
      }
    }
  };

  const onDelta = (data: {
    text?: string;
    definite?: boolean;
    definite_utterance?: string;
    language?: string;
  }) => {
    const text = data.text ?? "";
    if (text) finalText = text;
    if (data.language?.trim()) lastLanguage = data.language.trim();
    if (!acceptingMic && !awaitingCloseResult) {
      discardRecognizedText();
      return;
    }
    if (text && (phase === "streaming" || awaitingCloseResult)) {
      const display = stripDiscardedPrefix(text, consumedText);
      opts.onPartial(display);
    }
    if (data.definite) {
      // 一句话识别一次交回全部分句。只取最后一句，长话就只剩后半截。
      emitUtterance(multilingual ? text || data.definite_utterance || "" : data.definite_utterance || text);
    }
  };
  const onDone = (data?: { text?: string; language?: string }) => {
    upstreamReady = false;
    if (data?.text?.trim()) finalText = data.text.trim();
    if (data?.language?.trim()) lastLanguage = data.language.trim();
    if (!acceptingMic && !awaitingCloseResult) {
      discardRecognizedText();
    } else if ((phase === "streaming" || phase === "arming" || multilingual || awaitingCloseResult) && finalText.trim()) {
      // 上游一包结束时常只给 done、不给 definite；这里必须落成一句
      emitUtterance(finalText);
    } else if (awaitingCloseResult) {
      awaitingCloseResult = false;
    }
    if (phase === "streaming" || phase === "arming" || multilingual) {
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
    lose(new Error(t("语音通道已断开")));
  };
  const onReady = () => resolveReady();

  socket.on("asr.ready", onReady);
  socket.on("asr.delta", onDelta);
  socket.on("asr.done", onDone);
  socket.on("asr.error", onError);
  socket.on("disconnect", onDisconnect);

  // 开房返回前识别会话已经 ready。没开麦时静音保活，避免 8 秒无音频被火山掐断。
  await ensureUpstream();
  if (closed) throw new Error(t("语音识别未能就绪"));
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
      if (isSpeech) {
        speechSeen = true;
        silenceFrames = 0;
        // 一句话识别要停顿后才出字。说话过程中先把「还在说」告诉上层，避免关麦倒计时把麦掐掉。
        opts.onSpeech?.();
      }

      if (phase !== "streaming" || !upstreamReady) {
        pushRing(pcm);
        beginArm();
        return;
      }

      sendPcmUpstream(pcm);
      if (!isSpeech && speechSeen) {
        silenceFrames += 1;
        if (silenceFrames >= END_SILENCE_FRAMES) {
          speechSeen = false;
          silenceFrames = 0;
          finishOpenUtterance();
        }
      }
    },
    setAcceptingMic: (on) => {
      const hadSpeech = speechSeen || Boolean(finalText.trim()) || ring.length > 0;
      micAudioLive = false;
      silenceFrames = 0;
      if (on) {
        acceptingMic = true;
        awaitingCloseResult = false;
        speechSeen = false;
        // 开麦：上一轮若已发送或已收尾，从这里起只认新字
        discardRecognizedText();
        ring.splice(0, ring.length);
      } else if (!acceptingMic) {
        // 已经关麦：不要重复发最后一包，继续等这一轮结果
        if (!closed) startKeepalive();
        return;
      } else {
        // 关麦：停收新声音。已采集未送出的帧先补给识别，再发最后一包等出字
        if (ring.length && upstreamReady && phase === "streaming") {
          flushRingUpstream();
        } else {
          ring.splice(0, ring.length);
        }
        const needEnd = hadSpeech || speechSeen;
        acceptingMic = false;
        speechSeen = false;
        if (needEnd) {
          awaitingCloseResult = true;
          finishOpenUtterance();
        } else {
          awaitingCloseResult = false;
        }
      }
      if (!closed) startKeepalive();
    },
    isAcceptingMic: () => acceptingMic && !closed,
    isHearingSpeech: () => acceptingMic && speechSeen && !closed,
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

/** 整段 TTS 回落（Socket 失败时用）。signal 中止时立刻停播，不等这一段下完。 */
export async function speakTextStream(opts: {
  token: string;
  text: string;
  signal?: AbortSignal;
  onAudible?: () => void;
}): Promise<void> {
  const native = getNativeVoice();
  if (!native && typeof Audio === "undefined") return;
  if (opts.signal?.aborted) return;
  const text = opts.text.trim();
  if (!text) return;
  const base = getVoiceEnv().httpBase() || voiceSocketOrigin();
  const streamFetch = getVoiceEnv().streamFetch ?? fetch;
  const chunks: Uint8Array[] = [];
  const nativePlayer = native
    ? createNativeStreamPlayer(opts.onAudible ? { onAudible: opts.onAudible } : undefined)
    : null;
  let res: Response;
  try {
    res = await streamFetch(`${base}/v1/ai/voice/tts/stream`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.token}`,
        "Content-Type": "application/json",
        "X-Hotel-Locale": getLocale(),
      },
      body: JSON.stringify({ text, locale: getLocale(), ...(native ? { format: "pcm" } : {}) }),
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
  } catch (error) {
    if (opts.signal?.aborted) return;
    throw error;
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(detail || t("TTS 失败（{status}）", { status: res.status }));
  }
  if (!res.body) throw new Error(t("无 TTS 响应体"));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  // 原生端边收边播：打断时立刻停声，不等下一包
  const stopNative = () => nativePlayer?.abort();
  if (nativePlayer) opts.signal?.addEventListener("abort", stopNative, { once: true });
  let nativeGotAudio = false;
  let carry = "";
  try {
    while (true) {
      if (opts.signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        return;
      }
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
        let data: { audio_base64?: string; format?: string; message?: string };
        try {
          data = JSON.parse(dataLines.join("\n")) as typeof data;
        } catch {
          continue;
        }
        if (event === "error") throw new Error(data.message || t("播报失败"));
        if (event !== "audio" || !data.audio_base64) continue;
        if (nativePlayer) {
          nativeGotAudio = true;
          nativePlayer.push(data.audio_base64, data.format);
        } else {
          chunks.push(base64ToBytes(data.audio_base64));
        }
      }
    }
    if (nativePlayer) {
      if (opts.signal?.aborted) return;
      if (!nativeGotAudio) throw new Error(t("播报失败"));
      await nativePlayer.end();
      return;
    }
  } catch (error) {
    nativePlayer?.abort();
    if (opts.signal?.aborted) return;
    throw error;
  } finally {
    opts.signal?.removeEventListener("abort", stopNative);
  }
  if (opts.signal?.aborted) return;
  if (!chunks.length) throw new Error(t("播报失败"));
  const parts = chunks.map((c) => {
    const copy = new Uint8Array(c.byteLength);
    copy.set(c);
    return copy;
  });
  const blob = new Blob(parts, { type: "audio/mpeg" });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  let settle = () => {};
  const donePlaying = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const stop = () => {
    try {
      audio.pause();
    } catch {
      /* ignore */
    }
    settle();
  };
  opts.signal?.addEventListener("abort", stop, { once: true });
  audio.addEventListener("ended", () => settle(), { once: true });
  audio.addEventListener(
    "playing",
    () => {
      if (!opts.signal?.aborted) opts.onAudible?.();
    },
    { once: true },
  );
  try {
    await applySystemDefaultSink(audio);
    if (opts.signal?.aborted) return;
    await audio.play().catch(() => undefined);
    await Promise.race([
      donePlaying,
      new Promise<void>((resolve) => setTimeout(resolve, 120_000)),
    ]);
  } finally {
    opts.signal?.removeEventListener("abort", stop);
    URL.revokeObjectURL(url);
  }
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
function watchPlaybackStart(
  audio: HTMLAudioElement,
  allow: () => boolean,
  onAudible?: () => void,
) {
  if (!onAudible) return;
  let noted = false;
  audio.addEventListener("playing", () => {
    if (noted || !allow()) return;
    noted = true;
    onAudible();
  });
}

/** 播报音频的采样率；与服务端合成参数一致 */
const TTS_SAMPLE_RATE = 24_000;

type StreamPlayer = {
  /** format 为服务端随包给出的编码；浏览器只会收到 mp3 */
  push: (audioBase64: string, format?: string) => void;
  end: () => Promise<void>;
  abort: () => void;
};

/**
 * 原生端播报：收到 PCM 就送系统播放器，无缝且能立刻打断。
 * 服务端还是旧版、只给 mp3 时，攒齐整段再播，保证有声音。
 */
function createNativeStreamPlayer(opts?: { onAudible?: () => void }): StreamPlayer {
  const native = getNativeVoice()!;
  let pcm: ReturnType<typeof native.openPcmPlayer> | null = null;
  let clip: ReturnType<typeof native.playClip> | null = null;
  const encoded: Uint8Array[] = [];
  let aborted = false;
  return {
    push: (audioBase64, format) => {
      if (aborted) return;
      if (format !== "pcm") {
        encoded.push(base64ToBytes(audioBase64));
        return;
      }
      pcm ??= native.openPcmPlayer({
        sampleRate: TTS_SAMPLE_RATE,
        ...(opts?.onAudible ? { onAudible: opts.onAudible } : {}),
      });
      pcm.push(audioBase64);
    },
    end: async () => {
      if (aborted) return;
      if (pcm) await pcm.end();
      if (aborted || !encoded.length) return;
      clip = native.playClip({ mime: "audio/mpeg", dataBase64: bytesToBase64(concatUint8(encoded)) });
      opts?.onAudible?.();
      await clip.done;
    },
    abort: () => {
      aborted = true;
      encoded.length = 0;
      pcm?.abort();
      clip?.stop();
    },
  };
}

function createStreamPlayer(opts?: { onAudible?: () => void }): StreamPlayer {
  if (getNativeVoice()) return createNativeStreamPlayer(opts);
  const player = createMp3StreamPlayer(opts);
  return { ...player, push: (audioBase64) => player.push(base64ToBytes(audioBase64)) };
}

function createMp3StreamPlayer(opts?: { onAudible?: () => void }): {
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
    let aborted = false;
    let live: HTMLAudioElement | null = null;
    let release: (() => void) | null = null;
    const MIN_BYTES = 16_384;

    const playNext = async () => {
      if (playBusy || aborted) return;
      const next = pending.shift();
      if (!next) return;
      playBusy = true;
      const url = URL.createObjectURL(new Blob([next as BlobPart], { type: "audio/mpeg" }));
      const audio = new Audio(url);
      live = audio;
      watchPlaybackStart(audio, () => !aborted, opts?.onAudible);
      try {
        await applySystemDefaultSink(audio);
        if (aborted) return;
        await audio.play();
        await new Promise<void>((resolve) => {
          release = resolve;
          audio.addEventListener("ended", () => resolve(), { once: true });
          setTimeout(() => resolve(), 60_000);
        });
      } catch {
        /* ignore */
      } finally {
        release = null;
        if (live === audio) live = null;
        URL.revokeObjectURL(url);
        playBusy = false;
        if (!aborted && pending.length) void playNext();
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
        aborted = true;
        finished = true;
        pending.length = 0;
        coalesced = [];
        coalescedBytes = 0;
        try {
          live?.pause();
        } catch {
          /* ignore */
        }
        release?.();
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
      sourceBuffer.appendBuffer(chunk as BufferSource);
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

  const markEnded = () => resolveEnded?.();
  audio.addEventListener("ended", markEnded, { once: true });
  watchPlaybackStart(audio, () => !closed, opts?.onAudible);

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
      // MSE 播完后 ended 经常不来。进度停住就当播完，避免 busy/门控一直挂着，麦还开着却发不出下一句。
      let lastTime = audio.currentTime;
      let lastMove = Date.now();
      const stallWatch = setInterval(() => {
        if (closed || audio.ended) {
          markEnded();
          return;
        }
        if (audio.currentTime > lastTime + 0.05) {
          lastTime = audio.currentTime;
          lastMove = Date.now();
          return;
        }
        const drained = queue.length === 0 && !sourceBuffer?.updating;
        if (endRequested && drained && audio.currentTime > 0.15 && Date.now() - lastMove > 1800) {
          markEnded();
        }
      }, 200);
      try {
        await Promise.race([
          endedPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 120_000)),
        ]);
      } finally {
        clearInterval(stallWatch);
      }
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

type TtsEpochPacket = { epoch?: number; audio_base64?: string; format?: string; message?: string };

/**
 * 随 LLM reply delta 增量送入双向 TTS，边生成边播报。
 * 每一轮有自己的 epoch：打断后晚到的音频对不上就丢，不等服务端回执。
 */
export async function createStreamingSpeaker(opts: {
  token: string;
  signal?: AbortSignal;
  onAudible?: () => void;
}): Promise<{
  pushCumulativeText: (fullText: string) => void;
  finish: () => Promise<void>;
  abort: () => void;
}> {
  const epoch = advanceTtsEpoch();
  let spoken = "";
  let pendingText = "";
  /** 用户打断。为 true 时不再走 HTTP 回落，避免取消之后又响一声。 */
  let userStopped = false;
  /** 这一代 socket 播报已作废（打断、超时或自然结束后不再收包）。 */
  let retired = false;
  const player = createStreamPlayer(
    opts.onAudible ? { onAudible: opts.onAudible } : undefined,
  );
  let failReady: (error: Error) => void = () => {};
  let failDone: (error: Error) => void = () => {};

  const acceptPacket = (data?: TtsEpochPacket) => {
    if (userStopped || retired || ttsEpochCurrent() !== epoch) return false;
    return data?.epoch === epoch;
  };

  let socket: Socket | null = null;
  let detachTts = () => {};

  const retireSocket = () => {
    if (retired) return;
    retired = true;
    advanceTtsEpoch();
    player.abort();
    try {
      socket?.emit("tts.abort", {});
    } catch {
      /* ignore */
    }
    detachTts();
  };

  const halt = () => {
    userStopped = true;
    pendingText = "";
    const err = new Error("TTS aborted");
    failReady(err);
    failDone(err);
    retireSocket();
  };

  if (opts.signal?.aborted) halt();
  else opts.signal?.addEventListener("abort", halt, { once: true });

  const fallbackSpeaker = () => {
    let last = "";
    return {
      pushCumulativeText: (fullText: string) => {
        if (!userStopped) last = fullText.trim();
      },
      finish: async () => {
        if (userStopped || !last) return;
        await speakTextStream({
          token: opts.token,
          text: last,
          ...(opts.signal ? { signal: opts.signal } : {}),
          ...(opts.onAudible ? { onAudible: opts.onAudible } : {}),
        });
      },
      abort: () => {
        last = "";
        halt();
      },
    };
  };

  try {
    socket = await ensureSharedVoiceSocket(opts.token);
  } catch {
    return fallbackSpeaker();
  }
  if (userStopped) return fallbackSpeaker();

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
    failDone = rejectDone;
  });
  // 打断可能发生在 finish() 开始等待之前，先接住拒绝，避免变成未处理的 Promise
  void done.catch(() => undefined);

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
    failReady = rejectReady;
  });

  const onAudio = (data: TtsEpochPacket) => {
    if (!acceptPacket(data) || !data.audio_base64) return;
    player.push(data.audio_base64, data.format);
  };
  const onDone = (data?: TtsEpochPacket) => {
    if (!acceptPacket(data)) return;
    resolveReady();
    resolveDone();
  };
  const onError = (data: TtsEpochPacket) => {
    if (!acceptPacket(data)) return;
    const err = new Error(data.message ?? "TTS failed");
    rejectReady(err);
    rejectDone(err);
  };
  const onReady = (data?: TtsEpochPacket) => {
    if (!acceptPacket(data)) return;
    resolveReady();
  };

  socket.on("tts.ready", onReady);
  socket.on("tts.audio", onAudio);
  socket.on("tts.done", onDone);
  socket.on("tts.error", onError);
  detachTts = () => {
    socket?.off("tts.ready", onReady);
    socket?.off("tts.audio", onAudio);
    socket?.off("tts.done", onDone);
    socket?.off("tts.error", onError);
  };
  socket.emit("tts.start", { epoch, locale: getLocale(), ...(getNativeVoice() ? { format: "pcm" } : {}) });

  const emitTtsText = (text: string) => {
    const piece = text.trim();
    if (!piece || userStopped || retired) return;
    socket?.emit("tts.text", { text: piece });
  };

  try {
    await Promise.race([
      ready,
      new Promise<void>((_, reject) => {
        setTimeout(() => reject(new Error(t("TTS 连接超时"))), 12_000);
      }),
    ]);
  } catch {
    // 超时或上游报错：这一代 socket 作废，整段改走 HTTP。用户打断则不要再响。
    if (!userStopped) retireSocket();
    return fallbackSpeaker();
  }

  return {
    pushCumulativeText: (fullText) => {
      if (userStopped) return;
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
      if (userStopped) return;
      if (pendingText.trim()) {
        emitTtsText(pendingText);
        pendingText = "";
      }
      socket?.emit("tts.end", {});
      setTimeout(() => resolveDone(), 8_000);
      await done.catch(() => undefined);
      if (userStopped) return;
      await player.end().catch(() => undefined);
      detachTts();
    },
    abort: () => {
      halt();
    },
  };
}

export { canUseBrowserVoice };
