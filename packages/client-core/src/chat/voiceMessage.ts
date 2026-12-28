import { t } from "../i18n";
import { getNativeVoice } from "../voice/native";

/** 真人聊天语音：浏览器 Opus / 原生 AAC 低码率，最长 1 分钟，体积贴近微信量级 */

export const CHAT_VOICE_MAX_MS = 60_000;
/** ~16 kbps Opus：1 分钟约 120KB */
export const CHAT_VOICE_BITRATE = 16_000;
export const CHAT_VOICE_MIN_MS = 400;

export function canRecordChatVoice(): boolean {
  if (getNativeVoice()) return true;
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia
  );
}

export function formatVoiceDurationLabel(durationMs: number): string {
  const sec = Math.max(1, Math.min(60, Math.round(durationMs / 1000)));
  return `${sec}″`;
}

export function pickVoiceMime(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) return "audio/webm;codecs=opus";
  if (MediaRecorder.isTypeSupported("audio/webm")) return "audio/webm";
  if (MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")) return "audio/ogg;codecs=opus";
  if (MediaRecorder.isTypeSupported("audio/mp4")) return "audio/mp4";
  return "audio/webm";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function floatToPcm16(input: Float32Array): Uint8Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const sample = Math.max(-1, Math.min(1, input[i] ?? 0));
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return new Uint8Array(out.buffer);
}

/** 把聊天语音解成 16kHz 单声道 PCM，供服务端转文字。 */
export async function decodeChatVoiceToPcm16k(media: {
  mime: string;
  dataBase64: string;
}): Promise<{ pcmBase64: string; sampleRate: 16000 }> {
  const native = getNativeVoice();
  if (native) return { pcmBase64: await native.decodeToPcm16k(media), sampleRate: 16000 };
  const AudioCtx =
    typeof window !== "undefined"
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx || typeof OfflineAudioContext === "undefined") {
    throw new Error(t("当前环境不能把语音转成文字"));
  }
  const binary = atob(media.dataBase64);
  const copy = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) copy[i] = binary.charCodeAt(i);
  const probe = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await probe.decodeAudioData(copy.buffer);
  } finally {
    await probe.close().catch(() => undefined);
  }
  const frameCount = Math.max(1, Math.ceil(decoded.duration * 16000));
  const offline = new OfflineAudioContext(1, frameCount, 16000);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return {
    pcmBase64: bytesToBase64(floatToPcm16(rendered.getChannelData(0))),
    sampleRate: 16000,
  };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("语音读取失败")); // i18n-ignore 内部吞掉，不显示
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

export type ChatVoiceCapture = {
  mime: string;
  durationMs: number;
  dataBase64: string;
};

/**
 * 按住说话录音。auto-stop 到 1 分钟。
 * cancel() 丢弃；stop() 交出压缩后的 blob。
 * start/stop 可重叠：松开时会等麦真正开起来再停，避免移动端录成静音。
 */
export class ChatVoiceRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private mime = pickVoiceMime();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopResolver: ((value: ChatVoiceCapture | null) => void) | null = null;
  private startGate: Promise<void> | null = null;
  private discarded = false;
  private nativeOn = false;
  /** 到 1 分钟自动停下的那一段。人松手时再交出去，否则整段会丢 */
  private autoStopped: Promise<ChatVoiceCapture | null> | null = null;

  get recording(): boolean {
    return this.nativeOn || this.recorder?.state === "recording";
  }

  get elapsedMs(): number {
    if (this.autoStopped) return CHAT_VOICE_MAX_MS;
    if (!this.startedAt) return 0;
    return Date.now() - this.startedAt;
  }

  async start(): Promise<void> {
    if (!canRecordChatVoice()) throw new Error(t("当前环境不能录音"));
    this.discarded = false;
    this.autoStopped = null;
    this.startGate = this.boot();
    try {
      await this.startGate;
    } finally {
      this.startGate = null;
    }
  }

  private async boot(): Promise<void> {
    await this.cleanupTracksOnly();
    const native = getNativeVoice();
    if (native) {
      if (!(await native.requestMicPermission())) {
        throw new Error(t("没有麦克风权限：请在系统设置里允许本应用使用麦克风"));
      }
      if (this.discarded) return;
      await native.startClip();
      if (this.discarded) {
        native.cancelClip();
        return;
      }
      this.nativeOn = true;
      this.startedAt = Date.now();
      this.armAutoStop();
      return;
    }
    this.mime = pickVoiceMime();
    this.chunks = [];
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1,
        },
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "NotAllowedError") throw new Error(t("没有麦克风权限，请允许使用麦克风后重试"));
      if (name === "NotFoundError") throw new Error(t("未检测到麦克风设备"));
      throw error;
    }
    if (this.discarded) {
      await this.cleanupTracksOnly();
      return;
    }
    const recorder = this.openRecorder(this.stream);
    this.recorder = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    recorder.onstop = () => {
      void this.finishStop();
    };
    this.startedAt = Date.now();
    recorder.start(200);
    this.armAutoStop();
  }

  private armAutoStop() {
    this.timer = setTimeout(() => {
      if (this.recording) this.autoStopped = this.finish();
    }, CHAT_VOICE_MAX_MS);
  }

  private openRecorder(stream: MediaStream): MediaRecorder {
    try {
      return new MediaRecorder(stream, {
        mimeType: this.mime,
        audioBitsPerSecond: CHAT_VOICE_BITRATE,
      });
    } catch {
      // 部分 WebView / Expo Web 不认 bitrate，退回默认仍是 Opus 小文件
      try {
        return new MediaRecorder(stream, { mimeType: this.mime });
      } catch {
        return new MediaRecorder(stream);
      }
    }
  }

  async stop(): Promise<ChatVoiceCapture | null> {
    if (this.startGate) {
      try {
        await this.startGate;
      } catch {
        return null;
      }
    }
    if (this.discarded) return null;
    return this.autoStopped ?? this.finish();
  }

  private async finish(): Promise<ChatVoiceCapture | null> {
    if (this.nativeOn) {
      this.nativeOn = false;
      const durationMs = Math.min(CHAT_VOICE_MAX_MS, this.elapsedMs);
      await this.cleanupTracksOnly();
      const clip = await getNativeVoice()?.stopClip().catch(() => null);
      if (!clip || durationMs < CHAT_VOICE_MIN_MS || !clip.dataBase64) return null;
      return { mime: clip.mime, dataBase64: clip.dataBase64, durationMs };
    }
    if (!this.recorder || this.recorder.state === "inactive") {
      return null;
    }
    return new Promise((resolve) => {
      this.stopResolver = resolve;
      try {
        if (this.recorder?.state === "recording") this.recorder.requestData();
        this.recorder?.stop();
      } catch {
        resolve(null);
        void this.cleanupTracksOnly();
      }
    });
  }

  cancel(): void {
    this.discarded = true;
    this.stopResolver = null;
    if (this.nativeOn) {
      this.nativeOn = false;
      getNativeVoice()?.cancelClip();
    }
    try {
      if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    } catch {
      /* ignore */
    }
    void this.cleanupTracksOnly();
  }

  private async finishStop() {
    const resolve = this.stopResolver;
    this.stopResolver = null;
    const durationMs = Math.min(CHAT_VOICE_MAX_MS, Math.max(0, Date.now() - this.startedAt));
    const mime = (this.recorder?.mimeType || this.mime).split(";")[0] || "audio/webm";
    const blob = new Blob(this.chunks, { type: mime });
    await this.cleanupTracksOnly();
    if (!resolve || this.discarded) return;
    if (durationMs < CHAT_VOICE_MIN_MS || blob.size < 200) {
      resolve(null);
      return;
    }
    try {
      const dataBase64 = await blobToBase64(blob);
      resolve({ mime, durationMs, dataBase64 });
    } catch {
      resolve(null);
    }
  }

  private async cleanupTracksOnly() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.chunks = [];
    this.startedAt = 0;
    this.recorder = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }
}
