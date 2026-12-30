import { gzipSync, gunzipSync } from "node:zlib";

const ProtocolVersion = { V1: 0b0001 };
const MessageType = {
  CLIENT_FULL_REQUEST: 0b0001,
  CLIENT_AUDIO_ONLY_REQUEST: 0b0010,
  SERVER_FULL_RESPONSE: 0b1001,
  SERVER_ERROR_RESPONSE: 0b1111,
};
const Flags = {
  POS_SEQUENCE: 0b0001,
  NEG_WITH_SEQUENCE: 0b0011,
};
const Serialization = { JSON: 0b0001 };
const Compression = { GZIP: 0b0001 };

export function buildAsrFullClientRequest(
  sequence: number,
  sampleRate = 16000,
  multilingual = false,
): Buffer {
  const payload = {
    user: { uid: "hotel-ai-guest" },
    audio: {
      format: "pcm",
      codec: "raw",
      rate: sampleRate,
      bits: 16,
      channel: 1,
    },
    request: multilingual
      ? {
          model_name: "bigmodel",
          enable_itn: true,
          enable_punc: true,
          enable_ddc: true,
          show_utterances: true,
          // 一句话识别才能自动判语种；实时接口目前只稳中英文
          enable_auto_lang: true,
          result_type: "full",
        }
      : {
          model_name: "bigmodel",
          enable_itn: true,
          enable_punc: true,
          enable_ddc: true,
          show_utterances: true,
          // 官方建议：二遍识别提升分句终稿准确率（流式上屏 + nostream 重识别）
          enable_nonstream: true,
          enable_lid: true,
          /** 静音判停（ms），官方推荐 800–1000 */
          end_window_size: 1000,
          /**
           * 起始阶段强制按有声处理，避免弱起音/短静音被过早判停或丢头字。
           * 官方推荐 1000，需配合 end_window_size。
           */
          force_to_speech_time: 1000,
          result_type: "full",
        },
  };
  return buildAsrPacket(
    MessageType.CLIENT_FULL_REQUEST,
    Flags.POS_SEQUENCE,
    sequence,
    gzipSync(Buffer.from(JSON.stringify(payload))),
  );
}

export function buildAsrAudioRequest(sequence: number, pcm: Buffer, isLast: boolean): Buffer {
  const flags = isLast ? Flags.NEG_WITH_SEQUENCE : Flags.POS_SEQUENCE;
  const actualSequence = isLast ? -Math.abs(sequence) : sequence;
  return buildAsrPacket(
    MessageType.CLIENT_AUDIO_ONLY_REQUEST,
    flags,
    actualSequence,
    gzipSync(pcm),
  );
}

function buildAsrHeader(messageType: number, flags: number): Buffer {
  return Buffer.from([
    (ProtocolVersion.V1 << 4) | 1,
    (messageType << 4) | flags,
    (Serialization.JSON << 4) | Compression.GZIP,
    0x00,
  ]);
}

function buildAsrPacket(
  messageType: number,
  flags: number,
  sequence: number,
  payload: Buffer,
): Buffer {
  const packet = Buffer.alloc(12 + payload.length);
  buildAsrHeader(messageType, flags).copy(packet, 0);
  packet.writeInt32BE(sequence, 4);
  packet.writeUInt32BE(payload.length, 8);
  payload.copy(packet, 12);
  return packet;
}

export type AsrServerResponse = {
  code: number;
  isLastPackage: boolean;
  payloadSequence: number;
  payloadSize: number;
  payloadMsg: unknown;
};

export function parseAsrServerResponse(message: Buffer): AsrServerResponse {
  const headerSize = (message[0]! & 0x0f) * 4;
  const messageType = message[1]! >> 4;
  const flags = message[1]! & 0x0f;
  const serialization = message[2]! >> 4;
  const compression = message[2]! & 0x0f;

  let offset = headerSize;
  const response: AsrServerResponse = {
    code: 0,
    isLastPackage: Boolean(flags & 0x02),
    payloadSequence: 0,
    payloadSize: 0,
    payloadMsg: null,
  };

  if (flags & 0x01) {
    response.payloadSequence = message.readInt32BE(offset);
    offset += 4;
  }
  if (flags & 0x04) {
    offset += 4;
  }

  if (messageType === MessageType.SERVER_FULL_RESPONSE) {
    response.payloadSize = message.readUInt32BE(offset);
    offset += 4;
  } else if (messageType === MessageType.SERVER_ERROR_RESPONSE) {
    response.code = message.readInt32BE(offset);
    response.payloadSize = message.readUInt32BE(offset + 4);
    offset += 8;
  }

  let payload = message.subarray(offset, offset + response.payloadSize);
  if (payload.length === 0) return response;

  if (compression === Compression.GZIP) {
    payload = gunzipSync(payload);
  }
  if (serialization === Serialization.JSON) {
    response.payloadMsg = JSON.parse(payload.toString("utf8"));
  }
  return response;
}

function asrTag(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    for (const key of ["lid_lang", "language", "lang", "auto_lang"]) {
      if (typeof row[key] === "string" && row[key].trim()) return row[key].trim();
    }
  }
  return "";
}

function readAsrLanguage(result: Record<string, unknown>, utterances: unknown): string {
  const direct =
    asrTag(result.language) ||
    asrTag(result.lang) ||
    asrTag(result.additions) ||
    asrTag(result);
  if (direct && direct !== (typeof result.text === "string" ? result.text.trim() : "")) return direct;
  if (!Array.isArray(utterances)) return "";
  for (let i = utterances.length - 1; i >= 0; i--) {
    const item = utterances[i] as Record<string, unknown> | undefined;
    const tag = asrTag(item?.additions) || asrTag(item?.language) || asrTag(item);
    if (tag) return tag;
  }
  return "";
}

export function extractAsrTranscript(payloadMsg: unknown): {
  text: string;
  definite: boolean;
  /** 最近一句已判定说完的文本（用于自动发送，避免重复累加） */
  definite_utterance: string;
  /** 识别引擎给出的语种标签，没有则为空 */
  language: string;
} {
  const empty = { text: "", definite: false, definite_utterance: "", language: "" };
  const payload = payloadMsg as Record<string, unknown> | undefined;
  if (!payload) return empty;

  const result = payload.result as Record<string, unknown> | undefined;
  if (!result) return empty;

  const text = typeof result.text === "string" ? result.text.trim() : "";
  const utterances = result.utterances as Array<{ text?: string; definite?: boolean }> | undefined;
  let definite = false;
  let definiteUtterance = "";
  const definitePieces: string[] = [];
  if (Array.isArray(utterances)) {
    for (const item of utterances) {
      if (item?.definite) {
        definite = true;
        const piece = typeof item.text === "string" ? item.text.trim() : "";
        if (piece) {
          definiteUtterance = piece;
          definitePieces.push(piece);
        }
      }
    }
  }
  // 对客一句话识别一次会带回多句。拼起来才能保住长话的前半截。
  if (definitePieces.length > 1) definiteUtterance = definitePieces.join("");
  return {
    text,
    definite,
    definite_utterance: definiteUtterance,
    language: readAsrLanguage(result, utterances),
  };
}
