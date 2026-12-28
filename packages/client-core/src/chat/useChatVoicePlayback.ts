import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, useApi } from "../client";
import { t } from "../i18n";
import { getNativeVoice } from "../voice/native";

type VoiceMedia = { mime: string; dataBase64: string };
type Playing = { mediaId: string; stop: () => void };

function createAudioEl(url: string): HTMLAudioElement {
  // Expo Web / iframe 里 new Audio() 偶发无声，用 createElement 更稳
  if (typeof document !== "undefined") {
    const el = document.createElement("audio");
    el.src = url;
    el.preload = "auto";
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    return el;
  }
  return new Audio(url);
}

function base64ToBlob(media: VoiceMedia): Blob {
  const binary = atob(media.dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: media.mime || "audio/webm" });
}

/** 开始播放一段语音；done 在播完或被停止时完成，放不出来时抛错 */
function startPlayback(media: VoiceMedia): { done: Promise<void>; stop: () => void } {
  const native = getNativeVoice();
  if (native) return native.playClip(media);

  const url = URL.createObjectURL(base64ToBlob(media));
  const audio = createAudioEl(url);
  let settle: () => void = () => undefined;
  const done = new Promise<void>((resolve, reject) => {
    settle = resolve;
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error(t("语音播放失败")));
    audio.play().catch(reject);
  }).finally(() => URL.revokeObjectURL(url));
  return {
    done,
    stop: () => {
      audio.pause();
      settle();
    },
  };
}

/**
 * 聊天语音播放：按 mediaId 拉取一次、本页内缓存。
 * 同一时刻只播一条。
 */
export function useChatVoicePlayback(opts: { onError: (message: string) => void }) {
  const api = useApi();
  const { onError } = opts;
  const cacheRef = useRef(new Map<string, VoiceMedia>());
  const playingRef = useRef<Playing | null>(null);
  /** 每次点击加一。拉取期间又点了别的，旧的那次作废 */
  const turnRef = useRef(0);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const stop = useCallback(() => {
    turnRef.current += 1;
    const current = playingRef.current;
    playingRef.current = null;
    current?.stop();
    setPlayingId(null);
  }, []);

  useEffect(() => {
    const cache = cacheRef.current;
    return () => {
      turnRef.current += 1;
      playingRef.current?.stop();
      playingRef.current = null;
      cache.clear();
    };
  }, []);

  const toggle = useCallback(
    async (mediaId: string) => {
      if (!mediaId) return;
      const wasPlaying = playingRef.current?.mediaId === mediaId;
      stop();
      if (wasPlaying) return;
      const turn = turnRef.current;
      try {
        let media = cacheRef.current.get(mediaId);
        if (!media) {
          const data = await api<{ mime: string; data_base64: string }>(
            `/v1/chat/voice-media/${encodeURIComponent(mediaId)}`,
          );
          media = { mime: data.mime, dataBase64: data.data_base64 };
          cacheRef.current.set(mediaId, media);
        }
        if (turnRef.current !== turn) return;
        const playback = startPlayback(media);
        playingRef.current = { mediaId, stop: playback.stop };
        setPlayingId(mediaId);
        await playback.done;
      } catch (err) {
        if (turnRef.current === turn) onError(errorMessage(err, t("语音播放失败")));
      } finally {
        if (turnRef.current === turn) {
          playingRef.current = null;
          setPlayingId(null);
        }
      }
    },
    [api, onError, stop],
  );

  return { playingId, toggle, stop };
}
