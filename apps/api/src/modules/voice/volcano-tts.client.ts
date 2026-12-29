import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import {
  EventType,
  MsgType,
  TtsMessage,
  ttsFinishConnection,
  ttsFinishSession,
  ttsFullClientRequest,
  ttsStartConnection,
  ttsStartSession,
  ttsTaskRequest,
} from "./openspeech-tts-protocol";

/** Agent Plan 专属 Key（通常 ark- 开头）走 /plan/；豆包语音控制台 Key 走标准域。 */
const TTS_HTTP_PLAN = "https://openspeech.bytedance.com/api/v3/plan/tts/unidirectional";
const TTS_HTTP_STANDARD = "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
const TTS_WS_UNI_PLAN = "wss://openspeech.bytedance.com/api/v3/plan/tts/unidirectional/stream";
const TTS_WS_UNI_STANDARD = "wss://openspeech.bytedance.com/api/v3/tts/unidirectional/stream";
const TTS_WS_BI_PLAN = "wss://openspeech.bytedance.com/api/v3/plan/tts/bidirection";
const TTS_WS_BI_STANDARD = "wss://openspeech.bytedance.com/api/v3/tts/bidirection";
const TTS_RESOURCE_ID = "seed-tts-2.0";

export const DEFAULT_TTS_SPEAKER = "zh_female_vv_uranus_bigtts";

/**
 * 语音合成 2.0 不指定语种时只走中英。界面语言要先换成接口认的语种代码。
 * 同时打开自动识别，播报里夹着的人名、房号也能读出来。
 */
const TTS_LANGUAGE: Record<string, string> = {
  en: "en",
  "zh-CN": "zh-cn",
  "zh-TW": "zh-cn",
  ja: "ja",
  ko: "ko",
  th: "th",
  vi: "vi",
  id: "id",
  es: "es-mx",
  fr: "fr",
  de: "de",
  it: "it",
  pt: "pt-br",
  ru: "ru",
  zh: "zh-cn",
};

export function ttsAdditions(locale?: string | null): string {
  const language = locale ? TTS_LANGUAGE[locale] : undefined;
  return JSON.stringify({
    enable_language_detector: true,
    ...(language ? { explicit_language: language } : {}),
  });
}

function isAgentPlanSpeechKey(apiKey: string): boolean {
  return /^ark-/i.test(apiKey.trim());
}

function ttsEndpoints(apiKey: string) {
  if (isAgentPlanSpeechKey(apiKey)) {
    return { http: TTS_HTTP_PLAN, wsUni: TTS_WS_UNI_PLAN, wsBi: TTS_WS_BI_PLAN };
  }
  return { http: TTS_HTTP_STANDARD, wsUni: TTS_WS_UNI_STANDARD, wsBi: TTS_WS_BI_STANDARD };
}

/** mp3 给浏览器；pcm（16 位单声道）给手机原生播放器，边到边播 */
export type TtsFormat = "mp3" | "pcm";

export function parseTtsFormat(value: unknown): TtsFormat {
  return value === "pcm" ? "pcm" : "mp3";
}

export type TtsAudioChunk = {
  audioBase64: string;
  format: string;
  sampleRate: number;
  final?: boolean;
};

/** HTTP chunked unidirectional：文本一次送完，音频分片流式返回。 */
export async function streamTtsHttp(opts: {
  apiKey: string;
  text: string;
  speaker?: string;
  locale?: string | null;
  sampleRate?: number;
  format?: TtsFormat | undefined;
  onChunk: (chunk: TtsAudioChunk) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const sampleRate = opts.sampleRate ?? 24000;
  const format = opts.format ?? "mp3";
  const speaker = opts.speaker ?? DEFAULT_TTS_SPEAKER;
  const endpoints = ttsEndpoints(opts.apiKey);
  const res = await fetch(endpoints.http, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": opts.apiKey,
      "X-Api-Resource-Id": TTS_RESOURCE_ID,
      "X-Control-Require-Usage-Tokens-Return": "*",
    },
    body: JSON.stringify({
      user: { uid: "hotel-ai-guest" },
      req_params: {
        text: opts.text,
        speaker,
        audio_params: {
          format,
          sample_rate: sampleRate,
        },
        additions: ttsAdditions(opts.locale),
      },
    }),
    signal: opts.signal,
  });

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`TTS HTTP failed (${res.status}): ${detail.slice(0, 200)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  let gotAudio = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const lines = carry.split(/\r?\n/);
    carry = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      const code = typeof data.code === "number" ? data.code : 0;
      if (code === 20000000) {
        opts.onChunk({
          audioBase64: "",
          format,
          sampleRate,
          final: true,
        });
        return;
      }
      if (code > 0 && code !== 0) {
        throw new Error(`TTS error code ${code}: ${JSON.stringify(data).slice(0, 200)}`);
      }
      if (typeof data.data === "string" && data.data) {
        gotAudio = true;
        opts.onChunk({
          audioBase64: data.data,
          format,
          sampleRate,
        });
      }
    }
  }

  if (!gotAudio) throw new Error("TTS HTTP returned no audio");
  opts.onChunk({ audioBase64: "", format, sampleRate, final: true });
}

/** WS 单向：完整文本一次发送，音频流式返回。 */
export function streamTtsWsUnidirectional(opts: {
  apiKey: string;
  text: string;
  speaker?: string;
  locale?: string | null;
  sampleRate?: number;
  format?: TtsFormat | undefined;
  onChunk: (chunk: TtsAudioChunk) => void;
}): Promise<void> {
  const sampleRate = opts.sampleRate ?? 24000;
  const format = opts.format ?? "mp3";
  const speaker = opts.speaker ?? DEFAULT_TTS_SPEAKER;
  const connectId = randomUUID();
  const endpoints = ttsEndpoints(opts.apiKey);

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(endpoints.wsUni, {
      headers: {
        "X-Api-Key": opts.apiKey,
        "X-Api-Resource-Id": TTS_RESOURCE_ID,
        "X-Api-Connect-Id": connectId,
        "X-Control-Require-Usage-Tokens-Return": "*",
      },
      maxPayload: 10 * 1024 * 1024,
    });

    let settled = false;
    const fail = (error: Error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };

    ws.on("open", () => {
      try {
        ws.send(
          ttsFullClientRequest({
            user: { uid: "hotel-ai-guest" },
            req_params: {
              text: opts.text,
              speaker,
              audio_params: {
                format,
                sample_rate: sampleRate,
              },
              additions: ttsAdditions(opts.locale),
            },
          }),
        );
      } catch (error) {
        fail(error instanceof Error ? error : new Error("TTS WS send failed"));
      }
    });

    ws.on("message", (raw) => {
      try {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        const msg = TtsMessage.fromBytes(buf);
        if (msg.type === MsgType.Error) {
          fail(new Error(`TTS error ${msg.errorCode}: ${msg.payload.toString("utf8")}`));
          return;
        }
        if (msg.type === MsgType.AudioOnlyServer && msg.payload.length) {
          opts.onChunk({
            audioBase64: msg.payload.toString("base64"),
            format,
            sampleRate,
          });
        }
        if (
          msg.type === MsgType.FullServerResponse &&
          (msg.event === EventType.SessionFinished || msg.event === EventType.ConnectionFinished)
        ) {
          if (!settled) {
            settled = true;
            opts.onChunk({ audioBase64: "", format, sampleRate, final: true });
            resolve();
          }
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        }
      } catch (error) {
        fail(error instanceof Error ? error : new Error("TTS WS parse failed"));
      }
    });

    ws.on("error", (error) => {
      fail(error instanceof Error ? error : new Error("TTS WS error"));
    });

    ws.on("close", () => {
      if (!settled) {
        settled = true;
        opts.onChunk({ audioBase64: "", format, sampleRate, final: true });
        resolve();
      }
    });
  });
}

export type TtsBidirectionalSession = {
  sendText: (text: string) => void;
  finish: () => void;
  close: () => void;
};

/** WS 双向：边推文本边收音频，适合对接 LLM reply delta。 */
export function openTtsBidirectional(opts: {
  apiKey: string;
  speaker?: string;
  locale?: string | null;
  sampleRate?: number;
  format?: TtsFormat | undefined;
  onChunk: (chunk: TtsAudioChunk) => void;
  onError: (error: Error) => void;
}): Promise<TtsBidirectionalSession> {
  const sampleRate = opts.sampleRate ?? 24000;
  const format = opts.format ?? "mp3";
  const speaker = opts.speaker ?? DEFAULT_TTS_SPEAKER;
  const connectId = randomUUID();
  const sessionId = randomUUID();
  const endpoints = ttsEndpoints(opts.apiKey);

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(endpoints.wsBi, {
      headers: {
        "X-Api-Key": opts.apiKey,
        "X-Api-Resource-Id": TTS_RESOURCE_ID,
        "X-Api-Connect-Id": connectId,
        "X-Control-Require-Usage-Tokens-Return": "*",
      },
      maxPayload: 10 * 1024 * 1024,
    });

    let ready = false;
    let sessionStarted = false;
    let finished = false;

    const baseParams = {
      speaker,
      audio_params: {
        format,
        sample_rate: sampleRate,
      },
      additions: ttsAdditions(opts.locale),
    };

    const fail = (error: Error) => {
      opts.onError(error);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      if (!ready) reject(error);
    };

    ws.on("open", () => {
      try {
        ws.send(ttsStartConnection());
      } catch (error) {
        fail(error instanceof Error ? error : new Error("TTS bi open failed"));
      }
    });

    ws.on("message", (raw) => {
      try {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        const msg = TtsMessage.fromBytes(buf);
        if (msg.type === MsgType.Error) {
          fail(new Error(`TTS error ${msg.errorCode}: ${msg.payload.toString("utf8")}`));
          return;
        }
        if (msg.type === MsgType.FullServerResponse) {
          if (msg.event === EventType.ConnectionStarted) {
            ws.send(
              ttsStartSession(sessionId, {
                event: EventType.StartSession,
                req_params: baseParams,
              }),
            );
            return;
          }
          if (msg.event === EventType.SessionStarted) {
            sessionStarted = true;
            if (!ready) {
              ready = true;
              resolve({
                sendText: (text) => {
                  if (!text || ws.readyState !== WebSocket.OPEN || finished) return;
                  ws.send(
                    ttsTaskRequest(sessionId, {
                      event: EventType.TaskRequest,
                      req_params: {
                        ...baseParams,
                        text,
                      },
                    }),
                  );
                },
                finish: () => {
                  if (ws.readyState !== WebSocket.OPEN || finished) return;
                  finished = true;
                  ws.send(ttsFinishSession(sessionId));
                },
                close: () => {
                  try {
                    if (ws.readyState === WebSocket.OPEN) {
                      if (!finished && sessionStarted) ws.send(ttsFinishSession(sessionId));
                      ws.send(ttsFinishConnection());
                    }
                    ws.close();
                  } catch {
                    /* ignore */
                  }
                },
              });
            }
            return;
          }
          if (msg.event === EventType.SessionFinished) {
            opts.onChunk({ audioBase64: "", format, sampleRate, final: true });
            try {
              ws.send(ttsFinishConnection());
              ws.close();
            } catch {
              /* ignore */
            }
            return;
          }
          if (msg.event === EventType.SessionFailed || msg.event === EventType.ConnectionFailed) {
            fail(new Error(`TTS session failed: ${msg.payload.toString("utf8")}`));
          }
        }
        if (msg.type === MsgType.AudioOnlyServer && msg.payload.length) {
          opts.onChunk({
            audioBase64: msg.payload.toString("base64"),
            format,
            sampleRate,
          });
        }
      } catch (error) {
        fail(error instanceof Error ? error : new Error("TTS bi parse failed"));
      }
    });

    ws.on("error", (error) => {
      fail(error instanceof Error ? error : new Error("TTS bi socket error"));
    });
  });
}
