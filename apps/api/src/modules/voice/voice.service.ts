import { randomUUID } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { LlmSettingsService } from "../llm/llm-settings.service";
import { openAsrStream, type AsrDelta, type AsrStreamSession } from "./volcano-asr.client";
import { currentUiLocale, normalizeLocale } from "../translate/locale";
import {
  DEFAULT_TTS_SPEAKER,
  openTtsBidirectional,
  streamTtsHttp,
  streamTtsWsUnidirectional,
  type TtsAudioChunk,
  type TtsBidirectionalSession,
  type TtsFormat,
} from "./volcano-tts.client";

type AsrHttpSession = {
  id: string;
  accountId: string;
  createdAt: number;
  lastText: string;
  closed: boolean;
  upstream: AsrStreamSession | null;
  listeners: Set<(event: string, data: unknown) => void>;
  pending: Array<{ event: string; data: unknown }>;
};

/** Expo / 不支持 duplex 的客户端：分片 POST + SSE，不依赖 ReadableStream 请求体。 */
const ASR_SESSION_TTL_MS = 5 * 60_000;

@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);
  private readonly asrSessions = new Map<string, AsrHttpSession>();

  constructor(
    private readonly llmSettings: LlmSettingsService,
    private readonly prisma: PrismaService,
  ) {}

  async requireSpeechKey(): Promise<{ apiKey: string }> {
    const creds = await this.llmSettings.resolveSpeechCredentials();
    if (!creds?.apiKey) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "Speech API key not configured (VOLCANO_SPEECH_API_KEY or volcano speech_api_key)",
      );
    }
    return { apiKey: creds.apiKey };
  }

  /** 音色来自 AI 账号实例，不在系统管理员处配置。 */
  async resolveVoiceProfile(principal: AuthPrincipal): Promise<{
    speaker: string;
    ai_instance_id: string | null;
  }> {
    const ai = await this.findAiInstanceForPrincipal(principal);
    return {
      speaker: ai?.voiceSpeaker?.trim() || DEFAULT_TTS_SPEAKER,
      ai_instance_id: ai?.id ?? null,
    };
  }

  private async findAiInstanceForPrincipal(principal: AuthPrincipal) {
    if (principal.role === AccountRole.AI) {
      const contact = await this.prisma.contact.findFirst({
        where: { accountId: principal.account_id, aiInstanceId: { not: null } },
        select: { aiInstanceId: true },
      });
      if (contact?.aiInstanceId) {
        return this.prisma.aIInstance.findUnique({ where: { id: contact.aiInstanceId } });
      }
      return null;
    }

    if (principal.role === AccountRole.GUEST) {
      const binding = await this.prisma.guestBinding.findFirst({
        where: {
          guestAccountId: principal.account_id,
          status: "active",
          unboundAt: null,
        },
        orderBy: { createdAt: "desc" },
      });
      if (binding?.roomId) {
        return this.prisma.aIInstance.findFirst({
          where: { roomId: binding.roomId, status: "active" },
        });
      }
    }

    return null;
  }

  async openAsr(opts: {
    sampleRate?: number;
    multilingual?: boolean;
    onDelta: (delta: AsrDelta) => void;
    onError: (error: Error) => void;
    onClose?: () => void;
  }) {
    const { apiKey } = await this.requireSpeechKey();
    const multilingual = opts.multilingual === true;
    try {
      return await openAsrStream({
        apiKey,
        sampleRate: opts.sampleRate,
        multilingual,
        onDelta: opts.onDelta,
        onError: opts.onError,
        onClose: opts.onClose,
      });
    } catch (error) {
      if (!multilingual) throw error;
      this.logger.warn(
        `multilingual ASR unavailable, fallback to realtime: ${error instanceof Error ? error.message : "unknown"}`,
      );
      return openAsrStream({
        apiKey,
        sampleRate: opts.sampleRate,
        multilingual: false,
        onDelta: opts.onDelta,
        onError: opts.onError,
        onClose: opts.onClose,
      });
    }
  }

  private emitAsr(session: AsrHttpSession, event: string, data: unknown) {
    if (!session.listeners.size) {
      session.pending.push({ event, data });
      return;
    }
    for (const listener of session.listeners) {
      try {
        listener(event, data);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  private purgeStaleAsrSessions() {
    const now = Date.now();
    for (const [id, session] of this.asrSessions) {
      if (session.closed || now - session.createdAt > ASR_SESSION_TTL_MS) {
        session.upstream?.close();
        this.asrSessions.delete(id);
      }
    }
  }

  async createAsrSession(opts: {
    principal: AuthPrincipal;
    sampleRate?: number;
  }): Promise<{ session_id: string }> {
    this.purgeStaleAsrSessions();
    const id = randomUUID();
    const session: AsrHttpSession = {
      id,
      accountId: opts.principal.account_id,
      createdAt: Date.now(),
      lastText: "",
      closed: false,
      upstream: null,
      listeners: new Set(),
      pending: [],
    };
    this.asrSessions.set(id, session);

    try {
      session.upstream = await this.openAsr({
        sampleRate: opts.sampleRate,
        onDelta: (delta) => {
          if (session.closed) return;
          if (delta.text) session.lastText = delta.text;
          this.emitAsr(session, "delta", {
            text: delta.text || session.lastText,
            definite: delta.definite,
            definite_utterance: delta.definite_utterance || "",
            language: delta.language || "",
          });
          if (delta.final) {
            this.emitAsr(session, "done", { text: session.lastText, language: delta.language || "" });
            this.closeAsrSession(id, opts.principal.account_id);
          }
        },
        onError: (error) => {
          this.emitAsr(session, "error", { message: error.message });
          this.closeAsrSession(id, opts.principal.account_id);
        },
        onClose: () => {
          if (!session.closed) {
            this.emitAsr(session, "done", { text: session.lastText });
            this.closeAsrSession(id, opts.principal.account_id);
          }
        },
      });
    } catch (error) {
      this.asrSessions.delete(id);
      throw error;
    }

    return { session_id: id };
  }

  private requireAsrSession(sessionId: string, accountId: string): AsrHttpSession {
    const session = this.asrSessions.get(sessionId);
    if (!session || session.accountId !== accountId || session.closed) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "ASR session not found");
    }
    return session;
  }

  subscribeAsrSession(
    sessionId: string,
    accountId: string,
    listener: (event: string, data: unknown) => void,
  ): () => void {
    const session = this.requireAsrSession(sessionId, accountId);
    session.listeners.add(listener);
    listener("ready", { ok: true, session_id: sessionId });
    const queued = session.pending.splice(0, session.pending.length);
    for (const item of queued) {
      try {
        listener(item.event, item.data);
      } catch {
        /* ignore */
      }
    }
    return () => {
      session.listeners.delete(listener);
    };
  }

  pushAsrAudio(opts: {
    sessionId: string;
    accountId: string;
    pcmBase64?: string;
    end?: boolean;
  }) {
    const session = this.requireAsrSession(opts.sessionId, opts.accountId);
    if (!session.upstream) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "ASR upstream not ready");
    }
    if (opts.end) {
      session.upstream.sendPcm(Buffer.alloc(0), true);
      return;
    }
    if (!opts.pcmBase64) return;
    session.upstream.sendPcm(Buffer.from(opts.pcmBase64, "base64"), false);
  }

  closeAsrSession(sessionId: string, accountId: string) {
    const session = this.asrSessions.get(sessionId);
    if (!session || session.accountId !== accountId) return;
    session.closed = true;
    session.upstream?.close();
    session.listeners.clear();
    this.asrSessions.delete(sessionId);
  }

  async streamTtsText(opts: {
    text: string;
    speaker?: string;
    locale?: string | null;
    format?: TtsFormat;
    principal?: AuthPrincipal;
    onChunk: (chunk: TtsAudioChunk) => void;
    signal?: AbortSignal;
  }) {
    const { apiKey } = await this.requireSpeechKey();
    const profile = opts.principal
      ? await this.resolveVoiceProfile(opts.principal)
      : { speaker: DEFAULT_TTS_SPEAKER };
    const speaker = opts.speaker?.trim() || profile.speaker || DEFAULT_TTS_SPEAKER;
    const locale = await this.resolveSpeechLocale(opts.principal, opts.locale);
    try {
      await streamTtsHttp({
        apiKey,
        text: opts.text,
        speaker,
        locale,
        format: opts.format,
        onChunk: opts.onChunk,
        signal: opts.signal,
      });
    } catch (error) {
      this.logger.warn(
        `TTS HTTP failed, falling back to WS uni: ${error instanceof Error ? error.message : "unknown"}`,
      );
      await streamTtsWsUnidirectional({
        apiKey,
        text: opts.text,
        speaker,
        locale,
        format: opts.format,
        onChunk: opts.onChunk,
      });
    }
  }

  async openTtsStream(opts: {
    speaker?: string;
    locale?: string | null;
    format?: TtsFormat;
    principal?: AuthPrincipal;
    onChunk: (chunk: TtsAudioChunk) => void;
    onError: (error: Error) => void;
  }): Promise<TtsBidirectionalSession> {
    const { apiKey } = await this.requireSpeechKey();
    const profile = opts.principal
      ? await this.resolveVoiceProfile(opts.principal)
      : { speaker: DEFAULT_TTS_SPEAKER };
    const speaker = opts.speaker?.trim() || profile.speaker || DEFAULT_TTS_SPEAKER;
    const locale = await this.resolveSpeechLocale(opts.principal, opts.locale);
    return openTtsBidirectional({
      apiKey,
      speaker,
      locale,
      format: opts.format,
      onChunk: opts.onChunk,
      onError: opts.onError,
    });
  }

  /** 把一段 16bit 单声道 PCM 转成文字。聊天语音转文字走这里。 */
  async transcribePcm(pcm: Buffer, sampleRate = 16000): Promise<{ text: string; language: string }> {
    if (!pcm.length) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "语音内容是空的");
    }
    const { apiKey } = await this.requireSpeechKey();
    const durationMs = Math.round((pcm.length / 2 / sampleRate) * 1000);
    const timeoutMs = Math.min(45_000, Math.max(12_000, durationMs + 10_000));
    let lastText = "";
    let lastLanguage = "";

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error("语音转文字超时")), timeoutMs);

      void openAsrStream({
        apiKey,
        sampleRate,
        multilingual: true,
        onDelta: (delta: AsrDelta) => {
          if (delta.text) lastText = delta.text;
          if (delta.language) lastLanguage = delta.language;
          if (delta.final) finish();
        },
        onError: (error) => finish(error),
        onClose: () => finish(),
      })
        .then((session) => {
          const frameBytes = Math.max(320, Math.round(sampleRate * 2 * 0.1));
          for (let offset = 0; offset < pcm.length; offset += frameBytes) {
            session.sendPcm(pcm.subarray(offset, Math.min(pcm.length, offset + frameBytes)), false);
          }
          session.sendPcm(Buffer.alloc(0), true);
        })
        .catch((error: unknown) => finish(error instanceof Error ? error : new Error("语音转文字失败")));
    });

    return { text: lastText.trim(), language: lastLanguage };
  }

  /** 播报用语种：请求头优先，没有时用账号记下的界面语言 */
  private async resolveSpeechLocale(
    principal: AuthPrincipal | undefined,
    explicit?: string | null,
  ): Promise<string | null> {
    const fromCall = normalizeLocale(explicit) ?? currentUiLocale();
    if (fromCall) return fromCall;
    if (!principal) return null;
    const account = await this.prisma.account.findUnique({
      where: { id: principal.account_id },
      select: { uiLocale: true },
    });
    return normalizeLocale(account?.uiLocale);
  }
}
