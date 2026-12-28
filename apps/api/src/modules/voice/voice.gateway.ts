import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from "@nestjs/websockets";
import { Logger } from "@nestjs/common";
import type { Namespace, Socket } from "socket.io";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthService } from "../auth/auth.service";
import { VoiceService } from "./voice.service";
import type { AsrStreamSession } from "./volcano-asr.client";
import { parseTtsFormat, type TtsBidirectionalSession } from "./volcano-tts.client";

type AuthedSocket = Socket & {
  principal?: AuthPrincipal;
  data: {
    asr?: AsrStreamSession | null;
    asrLastText?: string;
    asrLastLanguage?: string;
    tts?: TtsBidirectionalSession | null;
    /** 当前允许出声的播放代际。打断或新一轮 start 会换掉它，旧回调就此失效。 */
    ttsEpoch?: number | null;
  };
};

function bearerFromHandshake(client: Socket): string | undefined {
  const raw =
    (client.handshake.auth?.token as string | undefined) ??
    (client.handshake.headers.authorization as string | undefined);
  if (!raw) return undefined;
  return raw.startsWith("Bearer ") ? raw : `Bearer ${raw}`;
}

/**
 * 移动端真流式语音通道（Socket.IO /voice）。
 * 鉴权走 namespace middleware，避免 connect 后 principal 未就绪就收到 asr.start。
 */
@WebSocketGateway({
  cors: { origin: true, credentials: true },
  namespace: "/voice",
})
export class VoiceGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(VoiceGateway.name);

  constructor(
    private readonly auth: AuthService,
    private readonly voice: VoiceService,
  ) {}

  afterInit(server: Namespace) {
    server.use(async (socket: AuthedSocket, next) => {
      try {
        socket.principal = await this.auth.resolveAccessToken(bearerFromHandshake(socket));
        next();
      } catch {
        next(new Error("unauthorized"));
      }
    });
  }

  handleConnection(client: AuthedSocket) {
    client.data.asr = null;
    client.data.tts = null;
    client.data.asrLastText = "";
    this.logger.log(`voice connected account=${client.principal?.account_id ?? "?"}`);
  }

  handleDisconnect(client: AuthedSocket) {
    try {
      client.data.asr?.close();
    } catch {
      /* ignore */
    }
    try {
      client.data.tts?.close();
    } catch {
      /* ignore */
    }
    client.data.asr = null;
    client.data.tts = null;
  }

  @SubscribeMessage("asr.start")
  async asrStart(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { sample_rate?: number; multilingual?: boolean },
  ) {
    if (!client.principal) {
      client.emit("asr.error", { message: "未登录或登录已失效" });
      return { ok: false, error: "unauthenticated" };
    }
    try {
      client.data.asr?.close();
    } catch {
      /* ignore */
    }
    client.data.asrLastText = "";
    client.data.asrLastLanguage = "";
    const startedAt = Date.now();
    try {
      const session = await this.voice.openAsr({
        sampleRate: body?.sample_rate ?? 16000,
        multilingual: body?.multilingual === true,
        onDelta: (delta) => {
          if (delta.text) client.data.asrLastText = delta.text;
          if (delta.language) client.data.asrLastLanguage = delta.language;
          client.emit("asr.delta", {
            text: delta.text || client.data.asrLastText || "",
            definite: delta.definite,
            definite_utterance: delta.definite_utterance || "",
            language: delta.language || client.data.asrLastLanguage || "",
          });
          if (delta.definite) {
            // 这一句的语种只跟这一句走，下一句重新认
            client.data.asrLastLanguage = delta.language || "";
          }
          if (delta.final) {
            client.emit("asr.done", {
              text: client.data.asrLastText || "",
              language: client.data.asrLastLanguage || "",
            });
            client.data.asr = null;
          }
        },
        onError: (error) => {
          client.emit("asr.error", { message: error.message });
          client.data.asr = null;
        },
        onClose: () => {
          if (client.data.asr) {
            client.emit("asr.done", {
              text: client.data.asrLastText || "",
              language: client.data.asrLastLanguage || "",
            });
            client.data.asr = null;
          }
        },
      });
      client.data.asr = session;
      this.logger.log(`asr.ready in ${Date.now() - startedAt}ms`);
      client.emit("asr.ready", { ok: true });
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "ASR start failed";
      this.logger.warn(`asr.start failed after ${Date.now() - startedAt}ms: ${message}`);
      client.emit("asr.error", { message });
      return { ok: false, error: message };
    }
  }

  @SubscribeMessage("asr.audio")
  asrAudio(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { pcm_base64?: string },
  ) {
    if (!client.data.asr) return { ok: false, error: "asr_not_started" };
    if (!body?.pcm_base64) return { ok: true };
    client.data.asr.sendPcm(Buffer.from(body.pcm_base64, "base64"), false);
    return { ok: true };
  }

  @SubscribeMessage("asr.end")
  asrEnd(@ConnectedSocket() client: AuthedSocket) {
    if (!client.data.asr) {
      client.emit("asr.done", {
        text: client.data.asrLastText || "",
        language: client.data.asrLastLanguage || "",
      });
      return { ok: true };
    }
    client.data.asr.sendPcm(Buffer.alloc(0), true);
    return { ok: true };
  }

  @SubscribeMessage("asr.abort")
  asrAbort(@ConnectedSocket() client: AuthedSocket) {
    try {
      client.data.asr?.close();
    } catch {
      /* ignore */
    }
    client.data.asr = null;
    return { ok: true };
  }

  @SubscribeMessage("tts.start")
  async ttsStart(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { speaker?: string; epoch?: number; locale?: string; format?: string },
  ) {
    if (!client.principal) {
      client.emit("tts.error", { message: "未登录或登录已失效" });
      return { ok: false, error: "unauthenticated" };
    }
    const epoch = typeof body?.epoch === "number" ? body.epoch : Date.now();
    // 先换代际，再关旧会话。已经排进回调的旧音频对不上代际，不会再发出去。
    client.data.ttsEpoch = epoch;
    try {
      client.data.tts?.close();
    } catch {
      /* ignore */
    }
    client.data.tts = null;
    try {
      const session = await this.voice.openTtsStream({
        speaker: body?.speaker,
        locale: body?.locale,
        format: parseTtsFormat(body?.format),
        principal: client.principal,
        onChunk: (chunk) => {
          if (client.data.ttsEpoch !== epoch) return;
          if (chunk.final) {
            client.emit("tts.done", {
              format: chunk.format,
              sample_rate: chunk.sampleRate,
              epoch,
            });
            client.data.tts = null;
            return;
          }
          if (chunk.audioBase64) {
            client.emit("tts.audio", {
              audio_base64: chunk.audioBase64,
              format: chunk.format,
              sample_rate: chunk.sampleRate,
              epoch,
            });
          }
        },
        onError: (error) => {
          if (client.data.ttsEpoch !== epoch) return;
          client.emit("tts.error", { message: error.message, epoch });
          client.data.tts = null;
        },
      });
      if (client.data.ttsEpoch !== epoch) {
        try {
          session.close();
        } catch {
          /* ignore */
        }
        return { ok: false, error: "superseded" };
      }
      client.data.tts = session;
      client.emit("tts.ready", { ok: true, epoch });
      return { ok: true };
    } catch (error) {
      if (client.data.ttsEpoch !== epoch) return { ok: false, error: "superseded" };
      const message = error instanceof Error ? error.message : "TTS start failed";
      client.emit("tts.error", { message, epoch });
      return { ok: false, error: message };
    }
  }

  @SubscribeMessage("tts.text")
  ttsText(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { text?: string },
  ) {
    if (!client.data.tts) return { ok: false, error: "tts_not_started" };
    if (body?.text) client.data.tts.sendText(body.text);
    return { ok: true };
  }

  @SubscribeMessage("tts.end")
  ttsEnd(@ConnectedSocket() client: AuthedSocket) {
    if (!client.data.tts) {
      client.emit("tts.done", { epoch: client.data.ttsEpoch ?? undefined });
      return { ok: true };
    }
    client.data.tts.finish();
    return { ok: true };
  }

  @SubscribeMessage("tts.abort")
  ttsAbort(@ConnectedSocket() client: AuthedSocket) {
    client.data.ttsEpoch = null;
    try {
      client.data.tts?.close();
    } catch {
      /* ignore */
    }
    client.data.tts = null;
    return { ok: true };
  }
}
