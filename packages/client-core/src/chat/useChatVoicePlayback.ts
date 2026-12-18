import { useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "../client";

type VoiceCache = { url: string; mime: string };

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

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * 聊天语音播放：按 mediaId 拉取一次、本地缓存 blob URL。
 * 同一时刻只播一条。
 */
export function useChatVoicePlayback() {
  const api = useApi();
  const cacheRef = useRef(new Map<string, VoiceCache>());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      try {
        audioRef.current?.pause();
      } catch {
        /* ignore */
      }
      audioRef.current = null;
      for (const item of cacheRef.current.values()) URL.revokeObjectURL(item.url);
      cacheRef.current.clear();
    };
  }, []);

  const stop = useCallback(() => {
    try {
      audioRef.current?.pause();
    } catch {
      /* ignore */
    }
    audioRef.current = null;
    setPlayingId(null);
  }, []);

  const toggle = useCallback(
    async (mediaId: string) => {
      if (!mediaId) return;
      if (playingId === mediaId) {
        stop();
        return;
      }
      stop();
      let cached = cacheRef.current.get(mediaId);
      if (!cached) {
        const data = await api<{
          mime: string;
          data_base64: string;
        }>(`/v1/chat/voice-media/${encodeURIComponent(mediaId)}`);
        const bytes = base64ToBytes(data.data_base64);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: data.mime || "audio/webm" });
        cached = { url: URL.createObjectURL(blob), mime: data.mime };
        cacheRef.current.set(mediaId, cached);
      }
      const audio = createAudioEl(cached.url);
      audioRef.current = audio;
      setPlayingId(mediaId);
      audio.onended = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setPlayingId(null);
        }
      };
      audio.onerror = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
          setPlayingId(null);
        }
      };
      await audio.play();
    },
    [api, playingId, stop],
  );

  return { playingId, toggle, stop };
}
