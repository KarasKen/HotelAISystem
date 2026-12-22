import { t } from "../i18n";

/** 真人聊天语音：浏览器 Opus 低码率，最长 1 分钟，体积贴近微信量级 */

export const CHAT_VOICE_MAX_MS = 60_000;
/** ~16 kbps Opus：1 分钟约 120KB */
export const CHAT_VOICE_BITRATE = 16_000;
export const CHAT_VOICE_MIN_MS = 400;

export function canRecordChatVoice(): boolean {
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
  blob: Blob;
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

  get recording(): boolean {
    return this.recorder?.state === "recording";
  }

  get elapsedMs(): number {
    if (!this.startedAt) return 0;
    return Date.now() - this.startedAt;
  }

  async start(): Promise<void> {
    if (!canRecordChatVoice()) throw new Error(t("当前环境不能录音"));
    this.discarded = false;
    this.startGate = this.boot();
    try {
      await this.startGate;
    } finally {
      this.startGate = null;
    }
  }

  private async boot(): Promise<void> {
    await this.cleanupTracksOnly();
    this.mime = pickVoiceMime();
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
      },
    });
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
    this.timer = setTimeout(() => {
      if (this.recording) void this.stop();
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
      resolve({ blob, mime, durationMs, dataBase64 });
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
