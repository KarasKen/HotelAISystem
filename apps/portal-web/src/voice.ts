import { ApiError, translate } from "./api";
import { loadSession } from "./session";

/** 与 api.ts 一致走当前页同源（dev 由 vite proxy 转到 API），避免跨域 duplex 流式请求体被浏览器静默打挂。 */
function voiceUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

function friendlyMediaError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/Permission denied|NotAllowedError|PermissionDeniedError/i.test(message)) {
    return "浏览器未授权麦克风，请在地址栏允许麦克风后重试";
  }
  if (/NotFoundError|DevicesNotFound/i.test(message)) {
    return "未检测到麦克风设备";
  }
  if (/NotReadableError|TrackStartError/i.test(message)) {
    return "麦克风被其他程序占用，请关闭后重试";
  }
  return message || "无法开启麦克风";
}

type SseHandler = {
  onEvent: (event: string, data: unknown) => void;
};

async function consumeSse(res: Response, handler: SseHandler): Promise<void> {
  if (!res.body) throw new ApiError(res.status, "无流式响应体");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const parts = carry.split("\n\n");
    carry = parts.pop() ?? "";
    for (const part of parts) {
      const lines = part.split(/\r?\n/);
      let event = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      try {
        handler.onEvent(event, JSON.parse(dataLines.join("\n")));
      } catch {
        /* ignore malformed */
      }
    }
  }
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/x-ndjson",
  };
}

/** 16kHz mono PCM 采集，边录边推送约 200ms 分包。 */
export class PcmMicStreamer {
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private pending = new Int16Array(0);
  private readonly frameSamples = 3200; // 200ms @ 16k

  async start(onFrame: (pcm: Int16Array) => void): Promise<void> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (error) {
      throw new Error(friendlyMediaError(error));
    }
    const context = new AudioContext();
    this.context = context;
    if (context.state === "suspended") {
      await context.resume().catch(() => undefined);
    }
    this.source = context.createMediaStreamSource(this.stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    this.processor = processor;
    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      const resampled = downsampleTo16k(input, context.sampleRate);
      const merged = new Int16Array(this.pending.length + resampled.length);
      merged.set(this.pending, 0);
      merged.set(resampled, this.pending.length);
      let offset = 0;
      while (offset + this.frameSamples <= merged.length) {
        onFrame(merged.subarray(offset, offset + this.frameSamples));
        offset += this.frameSamples;
      }
      this.pending = merged.subarray(offset);
    };
    const mute = context.createGain();
    mute.gain.value = 0;
    this.source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
  }

  async stop(): Promise<Int16Array> {
    const leftover = this.pending;
    this.pending = new Int16Array(0);
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      await this.context?.close();
    } catch {
      /* ignore */
    }
    this.processor = null;
    this.source = null;
    this.context = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    return leftover;
  }
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]!));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const idx = Math.floor(i * ratio);
    const s = Math.max(-1, Math.min(1, input[idx]!));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 流式 ASR：边说边出字。 */
export async function streamAsr(opts: {
  token: string;
  onPartial: (text: string) => void;
  onReady?: () => void;
}): Promise<{
  pushPcm: (pcm: Int16Array) => void;
  end: () => Promise<string>;
  abort: () => void;
}> {
  const token = loadSession()?.accessToken ?? opts.token;
  let finalText = "";
  let streamError: string | null = null;
  let resolveEnd!: (text: string) => void;
  let rejectEnd!: (error: Error) => void;
  const ended = new Promise<string>((resolve, reject) => {
    resolveEnd = resolve;
    rejectEnd = reject;
  });

  const encoder = new TextEncoder();
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  const ndjsonBody = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      controller.enqueue(encoder.encode(JSON.stringify({ type: "start", sample_rate: 16000 }) + "\n"));
    },
    cancel() {
      closed = true;
    },
  });

  const pushLine = (obj: unknown) => {
    if (!streamController || closed) return;
    streamController.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
  };

  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  let readySettled = false;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolve();
    };
    rejectReady = (error) => {
      if (readySettled) return;
      readySettled = true;
      reject(error);
    };
  });

  const resPromise = fetch(voiceUrl("/v1/ai/voice/asr/stream"), {
    method: "POST",
    headers: authHeaders(token),
    body: ndjsonBody,
    // @ts-expect-error duplex is required for streaming request bodies in Chromium
    duplex: "half",
  });

  void (async () => {
    try {
      const res = await resPromise;
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new ApiError(res.status, translate(text || `ASR 失败（${res.status}）`));
      }
      await consumeSse(res, {
        onEvent: (event, data) => {
          if (event === "ready") {
            opts.onReady?.();
            resolveReady();
            return;
          }
          if (event === "delta") {
            const text = (data as { text?: string }).text ?? "";
            if (text) {
              finalText = text;
              opts.onPartial(text);
            }
            return;
          }
          if (event === "done") {
            finalText = (data as { text?: string }).text ?? finalText;
            resolveReady();
            resolveEnd(finalText);
            return;
          }
          if (event === "error") {
            streamError = (data as { message?: string }).message ?? "ASR failed";
            const err = new Error(translate(streamError));
            rejectReady(err);
            rejectEnd(err);
          }
        },
      });
      if (streamError) {
        const err = new Error(translate(streamError));
        rejectReady(err);
        rejectEnd(err);
      } else {
        resolveReady();
        resolveEnd(finalText);
      }
    } catch (error) {
      const err = error instanceof Error ? error : new Error("ASR failed");
      rejectReady(err);
      rejectEnd(err);
    }
  })();

  const readyOrTimeout = Promise.race([
    ready,
    new Promise<void>((_, reject) => {
      window.setTimeout(() => reject(new Error("语音识别连接超时，请刷新后重试")), 12_000);
    }),
  ]);
  await readyOrTimeout;

  return {
    pushPcm: (pcm) => {
      if (!pcm.length) return;
      pushLine({ type: "audio", pcm_base64: int16ToBase64(pcm) });
    },
    end: async () => {
      pushLine({ type: "end" });
      try {
        streamController?.close();
      } catch {
        /* ignore */
      }
      closed = true;
      return ended;
    },
    abort: () => {
      closed = true;
      try {
        streamController?.error(new Error("aborted"));
      } catch {
        /* ignore */
      }
      rejectReady(new Error("ASR aborted"));
      rejectEnd(new Error("ASR aborted"));
    },
  };
}

/** 流式播放 TTS（完整文本 → 音频分片）。 */
export async function speakTextStream(opts: {
  token: string;
  text: string;
}): Promise<void> {
  const token = loadSession()?.accessToken ?? opts.token;
  const text = opts.text.trim();
  if (!text) return;

  // MediaSource 不稳时回落整段 blob
  try {
    await speakViaMediaSource(token, text);
  } catch {
    await speakViaBlobFallback(token, text);
  }
}

async function speakViaMediaSource(token: string, text: string): Promise<void> {
  const mediaSource = new MediaSource();
  const audio = new Audio();
  audio.src = URL.createObjectURL(mediaSource);
  const sourceOpen = new Promise<SourceBuffer>((resolve, reject) => {
    mediaSource.addEventListener("sourceopen", () => {
      try {
        resolve(mediaSource.addSourceBuffer("audio/mpeg"));
      } catch (error) {
        reject(error);
      }
    });
  });

  const playPromise = audio.play().catch(() => undefined);
  const res = await fetch(voiceUrl("/v1/ai/voice/tts/stream"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ApiError(res.status, translate(detail || `TTS 失败（${res.status}）`));
  }

  const sourceBuffer = await sourceOpen;
  const queue: Uint8Array[] = [];
  let appending = false;
  let ended = false;

  const pump = () => {
    if (appending || !queue.length || sourceBuffer.updating) return;
    appending = true;
    const next = queue.shift()!;
    const copy = new Uint8Array(next.byteLength);
    copy.set(next);
    sourceBuffer.appendBuffer(copy);
  };
  sourceBuffer.addEventListener("updateend", () => {
    appending = false;
    if (queue.length) pump();
    else if (ended && mediaSource.readyState === "open") {
      try {
        mediaSource.endOfStream();
      } catch {
        /* ignore */
      }
    }
  });

  let streamError: string | null = null;
  await consumeSse(res, {
    onEvent: (event, data) => {
      if (event === "audio") {
        const b64 = (data as { audio_base64?: string }).audio_base64;
        if (!b64) return;
        queue.push(base64ToBytes(b64));
        pump();
        return;
      }
      if (event === "done") {
        ended = true;
        if (!sourceBuffer.updating && !queue.length && mediaSource.readyState === "open") {
          try {
            mediaSource.endOfStream();
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (event === "error") {
        streamError = (data as { message?: string }).message ?? "TTS failed";
      }
    },
  });

  await playPromise;
  if (streamError) throw new ApiError(500, translate(streamError));
  await waitAudioEnded(audio);
  URL.revokeObjectURL(audio.src);
}

async function speakViaBlobFallback(token: string, text: string): Promise<void> {
  const chunks: Uint8Array[] = [];
  const res = await fetch(voiceUrl("/v1/ai/voice/tts/stream"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ApiError(res.status, translate(detail || `TTS 失败（${res.status}）`));
  }
  let streamError: string | null = null;
  await consumeSse(res, {
    onEvent: (event, data) => {
      if (event === "audio") {
        const b64 = (data as { audio_base64?: string }).audio_base64;
        if (b64) chunks.push(base64ToBytes(b64));
      } else if (event === "error") {
        streamError = (data as { message?: string }).message ?? "TTS failed";
      }
    },
  });
  if (streamError) throw new ApiError(500, translate(streamError));
  if (!chunks.length) return;
  const blob = new Blob(
    chunks.map((c) => {
      const copy = new Uint8Array(c.byteLength);
      copy.set(c);
      return copy;
    }),
    { type: "audio/mpeg" },
  );
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  await audio.play().catch(() => undefined);
  await waitAudioEnded(audio);
  URL.revokeObjectURL(url);
}

/**
 * 随 LLM reply delta 增量送入双向 TTS。
 * delta 为累计全文时，只发送新增后缀。
 */
export async function createStreamingSpeaker(opts: {
  token: string;
}): Promise<{
  pushCumulativeText: (fullText: string) => void;
  finish: () => Promise<void>;
  abort: () => void;
}> {
  const token = loadSession()?.accessToken ?? opts.token;
  let spoken = "";
  let streamError: string | null = null;
  let resolveDone!: () => void;
  let rejectDone!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const encoder = new TextEncoder();
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  const ndjsonBody = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      controller.enqueue(encoder.encode(JSON.stringify({ type: "start" }) + "\n"));
    },
  });
  const pushLine = (obj: unknown) => {
    streamController?.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
  };

  const playQueue: Uint8Array[] = [];
  let playBusy = false;
  let streamFinished = false;

  const playNext = async () => {
    if (playBusy) return;
    const next = playQueue.shift();
    if (!next) return;
    playBusy = true;
    const copy = new Uint8Array(next.byteLength);
    copy.set(next);
    const blob = new Blob([copy], { type: "audio/mpeg" });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    try {
      await audio.play();
      await waitAudioEnded(audio);
    } catch {
      /* ignore playback errors */
    } finally {
      URL.revokeObjectURL(url);
      playBusy = false;
      if (playQueue.length) void playNext();
    }
  };

  const resPromise = fetch(voiceUrl("/v1/ai/voice/tts/bidirection"), {
    method: "POST",
    headers: authHeaders(token),
    body: ndjsonBody,
    // @ts-expect-error duplex required for request streaming
    duplex: "half",
  });

  void (async () => {
    try {
      const res = await resPromise;
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new ApiError(res.status, translate(text || `TTS 失败（${res.status}）`));
      }
      await consumeSse(res, {
        onEvent: (event, data) => {
          if (event === "audio") {
            const b64 = (data as { audio_base64?: string }).audio_base64;
            if (b64) {
              playQueue.push(base64ToBytes(b64));
              void playNext();
            }
            return;
          }
          if (event === "done") {
            streamFinished = true;
            resolveDone();
            return;
          }
          if (event === "error") {
            streamError = (data as { message?: string }).message ?? "TTS failed";
            rejectDone(new Error(translate(streamError)));
          }
        },
      });
      if (streamError) rejectDone(new Error(translate(streamError)));
      else resolveDone();
    } catch (error) {
      rejectDone(error instanceof Error ? error : new Error("TTS failed"));
    }
  })();

  return {
    pushCumulativeText: (fullText) => {
      const next = fullText.trim();
      if (!next) return;
      if (next.startsWith(spoken)) {
        const suffix = next.slice(spoken.length);
        if (!suffix) return;
        pushLine({ type: "text", text: suffix });
        spoken = next;
        return;
      }
      // 无法对齐时送剩余部分，避免重复朗读已说过的前缀
      pushLine({ type: "text", text: next });
      spoken = next;
    },
    finish: async () => {
      pushLine({ type: "end" });
      try {
        streamController?.close();
      } catch {
        /* ignore */
      }
      await done;
      // 等播放队列排空
      while (playBusy || playQueue.length) {
        await new Promise((r) => window.setTimeout(r, 80));
        if (!streamFinished && !playBusy && !playQueue.length) break;
      }
    },
    abort: () => {
      try {
        streamController?.error(new Error("aborted"));
      } catch {
        /* ignore */
      }
      rejectDone(new Error("TTS aborted"));
    },
  };
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function waitAudioEnded(audio: HTMLAudioElement): Promise<void> {
  return new Promise((resolve) => {
    if (audio.ended) {
      resolve();
      return;
    }
    audio.addEventListener("ended", () => resolve(), { once: true });
    window.setTimeout(() => resolve(), 120_000);
  });
}
