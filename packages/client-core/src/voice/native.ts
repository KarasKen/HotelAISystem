/**
 * 原生 App 的录音 / 播放能力。
 * 原生端没有 MediaRecorder、getUserMedia、Audio，由各端把系统能力接到这里；
 * 识别、打断、自动发送等流程仍然只在 client-core 里有一份。
 * 音频一律用 base64 过桥；PCM 为 16bit 小端单声道。
 */

export type MicPermission = "granted" | "prompt" | "denied";

export type NativeVoiceClip = { mime: string; dataBase64: string; durationMs: number };

export interface NativePcmPlayer {
  push(pcmBase64: string): void;
  /** 不再有新数据；全部播完（或被中止）后返回 */
  end(): Promise<void>;
  abort(): void;
}

export interface NativeVoiceBridge {
  micPermission(): Promise<MicPermission>;
  requestMicPermission(): Promise<boolean>;

  /** 持续采音：16kHz，每几十毫秒回调一次 */
  startPcm(onChunk: (pcmBase64: string) => void): Promise<void>;
  stopPcm(): Promise<void>;
  /** 流式播报：边收边播，真正出声时回调 onAudible */
  openPcmPlayer(opts: { sampleRate: number; onAudible?: () => void }): NativePcmPlayer;

  /** 按住说话：录成一个压缩文件 */
  startClip(): Promise<void>;
  stopClip(): Promise<NativeVoiceClip | null>;
  cancelClip(): void;

  /** 播放一段完整音频；播完或被停止后返回 */
  playClip(clip: { mime: string; dataBase64: string }): { done: Promise<void>; stop: () => void };
  /** 解成 16kHz 单声道 PCM，供转文字 */
  decodeToPcm16k(clip: { mime: string; dataBase64: string }): Promise<string>;
}

let bridge: NativeVoiceBridge | null = null;

export function configureNativeVoice(next: NativeVoiceBridge | null): void {
  bridge = next;
}

/** 浏览器环境为 null，走 Web 音频接口 */
export function getNativeVoice(): NativeVoiceBridge | null {
  return bridge;
}
