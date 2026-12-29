import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import {
  buildAsrAudioRequest,
  buildAsrFullClientRequest,
  extractAsrTranscript,
  parseAsrServerResponse,
} from "./openspeech-asr-protocol";

/** Agent Plan 专属 Key 走 /plan/；豆包语音控制台 Key 走标准域。 */
const ASR_URL_PLAN = "wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_async";
const ASR_URL_STANDARD = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const ASR_URL_PLAN_NOSTREAM = "wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_nostream";
const ASR_URL_STANDARD_NOSTREAM = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream";
const ASR_RESOURCE_ID = "volc.seedasr.sauc.duration";

function asrUrlForKey(apiKey: string, multilingual: boolean): string {
  const plan = /^ark-/i.test(apiKey.trim());
  if (multilingual) return plan ? ASR_URL_PLAN_NOSTREAM : ASR_URL_STANDARD_NOSTREAM;
  return plan ? ASR_URL_PLAN : ASR_URL_STANDARD;
}

export type AsrDelta = {
  text: string;
  definite: boolean;
  definite_utterance: string;
  language: string;
  final: boolean;
};

export type AsrStreamSession = {
  sendPcm: (pcm: Buffer, isLast?: boolean) => void;
  close: () => void;
};

const ASR_OPEN_TIMEOUT_MS = 8_000;

export function openAsrStream(opts: {
  apiKey: string;
  sampleRate?: number;
  /** 对客 AI：一句话识别 + 自动语种，才能听日语等小语种 */
  multilingual?: boolean;
  onDelta: (delta: AsrDelta) => void;
  onError: (error: Error) => void;
  onClose?: () => void;
}): Promise<AsrStreamSession> {
  const sampleRate = opts.sampleRate ?? 16000;
  const multilingual = opts.multilingual === true;
  const requestId = randomUUID();
  const url = asrUrlForKey(opts.apiKey, multilingual);

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        "X-Api-Key": opts.apiKey,
        "X-Api-Resource-Id": ASR_RESOURCE_ID,
        "X-Api-Request-Id": requestId,
        "X-Api-Connect-Id": requestId,
        "X-Api-Sequence": "-1",
      },
      maxPayload: 10 * 1024 * 1024,
      handshakeTimeout: ASR_OPEN_TIMEOUT_MS,
    });

    let seq = 1;
    let settled = false;
    let finished = false;

    const openTimer = setTimeout(() => {
      fail(new Error("火山语音识别建连超时，请检查网络或语音 Key"));
    }, ASR_OPEN_TIMEOUT_MS);

    const fail = (error: Error) => {
      clearTimeout(openTimer);
      if (!settled) {
        settled = true;
        reject(error);
      } else {
        opts.onError(error);
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };

    ws.on("open", () => {
      try {
        ws.send(buildAsrFullClientRequest(seq++, sampleRate, multilingual));
        clearTimeout(openTimer);
        settled = true;
        resolve({
          sendPcm: (pcm, isLast = false) => {
            if (ws.readyState !== WebSocket.OPEN || finished) return;
            const current = seq++;
            ws.send(buildAsrAudioRequest(current, pcm, isLast));
            if (isLast) finished = true;
          },
          close: () => {
            try {
              if (ws.readyState === WebSocket.OPEN && !finished) {
                const current = seq++;
                ws.send(buildAsrAudioRequest(current, Buffer.alloc(0), true));
                finished = true;
              } else {
                ws.close();
              }
            } catch {
              try {
                ws.close();
              } catch {
                /* ignore */
              }
            }
          },
        });
      } catch (error) {
        fail(error instanceof Error ? error : new Error("ASR handshake failed"));
      }
    });

    ws.on("message", (raw) => {
      try {
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        const parsed = parseAsrServerResponse(buf);
        if (parsed.code && parsed.code !== 0) {
          const hint =
            parsed.code === 45000081
              ? "（等包超时：8 秒内未收到音频，请确认麦克风有数据后重开麦）"
              : "";
          fail(new Error(`ASR error code ${parsed.code}${hint}`));
          return;
        }
        const { text, definite, definite_utterance, language } = extractAsrTranscript(parsed.payloadMsg);
        if (text || definite || parsed.isLastPackage) {
          opts.onDelta({
            text,
            definite,
            definite_utterance,
            language,
            final: parsed.isLastPackage,
          });
        }
        if (parsed.isLastPackage) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        }
      } catch (error) {
        fail(error instanceof Error ? error : new Error("ASR parse failed"));
      }
    });

    ws.on("error", (error) => {
      fail(error instanceof Error ? error : new Error("ASR socket error"));
    });

    ws.on("close", () => {
      clearTimeout(openTimer);
      if (!settled) {
        fail(new Error("火山语音识别连接被关闭"));
        return;
      }
      opts.onClose?.();
    });
  });
}
