import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../client";
import { t, useLocale } from "../i18n";
import { decodeChatVoiceToPcm16k } from "./voiceMessage";

type AssistEntry = { text: string; busy: boolean };

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 真人聊天：按条翻译、语音转文字。结果跟当前界面语言走，换会话或换语言就清空。 */
export function useChatMessageAssist(opts: {
  enabled: boolean;
  conversationId: string | null;
  setError: (message: string | null) => void;
}) {
  const { enabled, conversationId, setError } = opts;
  const api = useApi();
  const locale = useLocale();
  const [translations, setTranslations] = useState<Record<string, AssistEntry>>({});
  const [transcripts, setTranscripts] = useState<Record<string, AssistEntry>>({});

  useEffect(() => {
    setTranslations({});
    setTranscripts({});
  }, [conversationId, locale, enabled]);

  const translateMessage = useCallback(
    async (messageId: string) => {
      if (!enabled || !messageId) return;
      const current = translations[messageId];
      if (current?.text) {
        setTranslations((prev) => {
          const next = { ...prev };
          delete next[messageId];
          return next;
        });
        return;
      }
      if (current?.busy) return;
      setTranslations((prev) => ({ ...prev, [messageId]: { text: "", busy: true } }));
      setError(null);
      try {
        const res = await api<{ translated?: string }>(`/v1/chat/messages/${encodeURIComponent(messageId)}/translate`, {
          method: "POST",
        });
        setTranslations((prev) => ({
          ...prev,
          [messageId]: { text: (res.translated ?? "").trim(), busy: false },
        }));
      } catch (err) {
        setTranslations((prev) => {
          const next = { ...prev };
          delete next[messageId];
          return next;
        });
        setError(errorMessage(err, t("翻译失败")));
      }
    },
    [api, enabled, setError, translations],
  );

  const transcribeVoice = useCallback(
    async (messageId: string, mediaId: string) => {
      if (!enabled || !messageId || !mediaId) return;
      const current = transcripts[messageId];
      if (current?.text) {
        setTranscripts((prev) => {
          const next = { ...prev };
          delete next[messageId];
          return next;
        });
        return;
      }
      if (current?.busy) return;
      setTranscripts((prev) => ({ ...prev, [messageId]: { text: "", busy: true } }));
      setError(null);
      try {
        const media = await api<{ data_base64: string }>(`/v1/chat/voice-media/${encodeURIComponent(mediaId)}`);
        const pcm = await decodeChatVoiceToPcm16k(base64ToBytes(media.data_base64));
        const res = await api<{ text?: string }>(`/v1/chat/voice-media/${encodeURIComponent(mediaId)}/transcribe`, {
          method: "POST",
          body: { pcm_base64: pcm.pcmBase64, sample_rate: pcm.sampleRate },
        });
        setTranscripts((prev) => ({
          ...prev,
          [messageId]: { text: (res.text ?? "").trim(), busy: false },
        }));
      } catch (err) {
        setTranscripts((prev) => {
          const next = { ...prev };
          delete next[messageId];
          return next;
        });
        setError(errorMessage(err, t("转文字失败")));
      }
    },
    [api, enabled, setError, transcripts],
  );

  return { translations, transcripts, translateMessage, transcribeVoice };
}
