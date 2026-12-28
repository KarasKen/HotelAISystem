import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import type { Request, Response } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AiVoiceCatalogService } from "./ai-voice-catalog.service";
import { VoiceService } from "./voice.service";
import { parseTtsFormat } from "./volcano-tts.client";

function writeSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function beginSse(res: Response) {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
}

@Controller("v1/ai/voice")
@UseGuards(AuthGuard)
export class VoiceController {
  constructor(
    private readonly voice: VoiceService,
    private readonly catalog: AiVoiceCatalogService,
  ) {}

  /** 可选音色目录（数据库为准，失效音色已自动剔除）+ 试听语言 */
  @Get("catalog")
  listCatalog() {
    return this.catalog.listActive();
  }

  /**
   * 试听并顺带验证音色：成功返回 mp3（base64）；音色失效会被自动下线并返回 removed=true。
   * 文本由服务端按语言固定，不接受自定义。
   */
  @Post("catalog/:id/preview")
  previewCatalogVoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { language?: string },
  ) {
    return this.catalog.preview(principal.account_id, id, body?.language);
  }

  /** 当前对客 AI 的语音画像（音色来自 AI 账号，非系统管理员配置） */
  @Get("profile")
  profile(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.voice.resolveVoiceProfile(principal);
  }

  /**
   * 兼容 Expo / 无 duplex 的 ASR：
   * 1) POST asr/sessions → { session_id }
   * 2) GET  asr/sessions/:id/events → SSE ready/delta/done/error
   * 3) POST asr/sessions/:id/audio  → { pcm_base64 } / { end:true }
   */
  @Post("asr/sessions")
  createAsrSession(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { sample_rate?: number },
  ) {
    return this.voice.createAsrSession({
      principal,
      sampleRate: body?.sample_rate,
    });
  }

  @Get("asr/sessions/:id/events")
  asrSessionEvents(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    beginSse(res);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      try {
        res.end();
      } catch {
        /* ignore */
      }
    };

    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = this.voice.subscribeAsrSession(id, principal.account_id, (event, data) => {
        if (closed) return;
        writeSse(res, event, data);
        if (event === "done" || event === "error") close();
      });
    } catch (error) {
      writeSse(res, "error", {
        message: error instanceof Error ? error.message : "ASR session failed",
      });
      close();
      return;
    }

    res.on("close", () => {
      unsubscribe?.();
      close();
    });
  }

  @Post("asr/sessions/:id/audio")
  pushAsrAudio(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { pcm_base64?: string; end?: boolean },
  ) {
    this.voice.pushAsrAudio({
      sessionId: id,
      accountId: principal.account_id,
      pcmBase64: body?.pcm_base64,
      end: Boolean(body?.end),
    });
    return { ok: true };
  }

  @Delete("asr/sessions/:id")
  closeAsrSession(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
  ) {
    this.voice.closeAsrSession(id, principal.account_id);
    return { ok: true };
  }

  /**
   * 流式 ASR：请求体为 NDJSON 行
   *   {"type":"start","sample_rate":16000}
   *   {"type":"audio","pcm_base64":"..."}
   *   {"type":"end"}
   * 响应 SSE：delta / done / error
   */
  @Post("asr/stream")
  async asrStream(@Req() req: Request, @Res() res: Response) {
    beginSse(res);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      try {
        res.end();
      } catch {
        /* ignore */
      }
    };

    let session: Awaited<ReturnType<VoiceService["openAsr"]>> | null = null;
    let lastText = "";
    let sampleRate = 16000;

    const abort = (message: string) => {
      writeSse(res, "error", { message });
      session?.close();
      close();
    };

    req.on("close", () => {
      session?.close();
      close();
    });

    try {
      let carry = "";
      for await (const chunk of req) {
        if (closed) break;
        carry += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
        const lines = carry.split(/\r?\n/);
        carry = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let msg: {
            type?: string;
            sample_rate?: number;
            pcm_base64?: string;
          };
          try {
            msg = JSON.parse(trimmed) as typeof msg;
          } catch {
            continue;
          }

          if (msg.type === "start") {
            sampleRate =
              typeof msg.sample_rate === "number" && msg.sample_rate > 0
                ? msg.sample_rate
                : 16000;
            session = await this.voice.openAsr({
              sampleRate,
              onDelta: (delta) => {
                if (closed) return;
                if (delta.text) lastText = delta.text;
                writeSse(res, "delta", {
                  text: delta.text || lastText,
                  definite: delta.definite,
                });
                if (delta.final) {
                  writeSse(res, "done", { text: lastText });
                  close();
                }
              },
              onError: (error) => abort(error.message),
              onClose: () => {
                if (!closed) {
                  writeSse(res, "done", { text: lastText });
                  close();
                }
              },
            });
            writeSse(res, "ready", { ok: true });
            continue;
          }

          if (msg.type === "audio") {
            if (!session) {
              abort("ASR session not started");
              return;
            }
            if (!msg.pcm_base64) continue;
            session.sendPcm(Buffer.from(msg.pcm_base64, "base64"), false);
            continue;
          }

          if (msg.type === "end") {
            if (!session) {
              abort("ASR session not started");
              return;
            }
            session.sendPcm(Buffer.alloc(0), true);
            continue;
          }
        }
      }
    } catch (error) {
      if (!closed) {
        abort(error instanceof Error ? error.message : "ASR stream failed");
      }
    }
  }

  /**
   * 流式 TTS（完整文本）：SSE audio / done / error
   */
  @Post("tts/stream")
  async ttsStream(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { text?: string; speaker?: string; locale?: string; format?: string },
    @Res() res: Response,
  ) {
    beginSse(res);
    const text = body.text?.trim() ?? "";
    if (!text) {
      writeSse(res, "error", { message: "text required" });
      res.end();
      return;
    }

    try {
      await this.voice.streamTtsText({
        text,
        speaker: body.speaker,
        locale: body.locale,
        format: parseTtsFormat(body.format),
        principal,
        onChunk: (chunk) => {
          if (chunk.final) {
            writeSse(res, "done", { format: chunk.format, sample_rate: chunk.sampleRate });
            return;
          }
          if (chunk.audioBase64) {
            writeSse(res, "audio", {
              audio_base64: chunk.audioBase64,
              format: chunk.format,
              sample_rate: chunk.sampleRate,
            });
          }
        },
      });
    } catch (error) {
      writeSse(res, "error", {
        message: error instanceof Error ? error.message : "TTS failed",
      });
    } finally {
      res.end();
    }
  }

  /**
   * 双向流式 TTS：请求体 NDJSON
   *   {"type":"start","speaker":"..."}
   *   {"type":"text","text":"..."}
   *   {"type":"end"}
   * 响应 SSE：audio / done / error
   */
  @Post("tts/bidirection")
  async ttsBidirection(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    beginSse(res);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      try {
        res.end();
      } catch {
        /* ignore */
      }
    };

    let session: Awaited<ReturnType<VoiceService["openTtsStream"]>> | null = null;
    req.on("close", () => {
      session?.close();
      close();
    });

    const abort = (message: string) => {
      writeSse(res, "error", { message });
      session?.close();
      close();
    };

    try {
      let carry = "";
      for await (const chunk of req) {
        if (closed) break;
        carry += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
        const lines = carry.split(/\r?\n/);
        carry = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let msg: { type?: string; text?: string; speaker?: string };
          try {
            msg = JSON.parse(trimmed) as typeof msg;
          } catch {
            continue;
          }

          if (msg.type === "start") {
            session = await this.voice.openTtsStream({
              speaker: msg.speaker,
              principal,
              onChunk: (audio) => {
                if (closed) return;
                if (audio.final) {
                  writeSse(res, "done", {
                    format: audio.format,
                    sample_rate: audio.sampleRate,
                  });
                  close();
                  return;
                }
                if (audio.audioBase64) {
                  writeSse(res, "audio", {
                    audio_base64: audio.audioBase64,
                    format: audio.format,
                    sample_rate: audio.sampleRate,
                  });
                }
              },
              onError: (error) => abort(error.message),
            });
            writeSse(res, "ready", { ok: true });
            continue;
          }

          if (msg.type === "text") {
            if (!session) {
              abort("TTS session not started");
              return;
            }
            if (msg.text) session.sendText(msg.text);
            continue;
          }

          if (msg.type === "end") {
            if (!session) {
              abort("TTS session not started");
              return;
            }
            session.finish();
            continue;
          }
        }
      }
    } catch (error) {
      if (!closed) {
        abort(error instanceof Error ? error.message : "TTS bidirection failed");
      }
    }
  }
}
