/**
 * 音色试听播放（只放一小段 mp3，同一时刻只有一路）。
 * 与对客语音引擎的流式播放无关；既没有 Audio 也没接原生播放的环境返回「不支持」，由上层提示。
 */

import { t } from "../i18n";
import { getNativeVoice } from "./native";

let currentAudio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;

let stopNativePreview: (() => void) | null = null;

export function canPlayPreview(): boolean {
  if (getNativeVoice()) return true;
  return (
    typeof Audio !== "undefined" &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof atob === "function"
  );
}

export function stopPreview(): void {
  stopNativePreview?.();
  stopNativePreview = null;
  if (currentAudio) {
    try {
      currentAudio.pause();
    } catch {
      /* ignore */
    }
    currentAudio = null;
  }
  if (currentUrl) {
    URL.revokeObjectURL(currentUrl);
    currentUrl = null;
  }
}

/** 播放一段 base64 mp3，播完（或被下一次试听打断）后返回 */
export async function playPreviewMp3(base64: string): Promise<void> {
  if (!canPlayPreview()) throw new Error(t("当前设备暂不支持试听播放"));
  stopPreview();
  const native = getNativeVoice();
  if (native) {
    const playing = native.playClip({ mime: "audio/mpeg", dataBase64: base64 });
    stopNativePreview = playing.stop;
    try {
      await playing.done;
    } finally {
      if (stopNativePreview === playing.stop) stopNativePreview = null;
    }
    return;
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
  const audio = new Audio(url);
  currentAudio = audio;
  currentUrl = url;
  try {
    await new Promise<void>((resolve, reject) => {
      audio.addEventListener("ended", () => resolve(), { once: true });
      audio.addEventListener("pause", () => resolve(), { once: true });
      audio.addEventListener("error", () => reject(new Error(t("试听音频播放失败"))), { once: true });
      audio.play().catch(reject);
    });
  } finally {
    if (currentAudio === audio) stopPreview();
  }
}
