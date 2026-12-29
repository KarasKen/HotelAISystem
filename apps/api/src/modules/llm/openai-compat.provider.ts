import { arkFetch } from "./ark-http";
import { normalizeIntentPayload } from "./intent-normalize";
import {
  estimateUsage,
  messagesText,
  parseProviderUsage,
  type LlmUsageSink,
} from "./llm-usage";
import {
  type LlmChatMessage,
  type LlmIntentResult,
  type LlmProvider,
  LlmRecoverableError,
} from "./llm.types";

/** reply_text 放最前，流式时尽早出可展示文案 */
const INTENT_SYSTEM = `你是酒店客房 AI。只输出一个 JSON 对象，不要 markdown。
字段顺序：reply_text, staff_summary, route, coverage, confidence, risk_flags, slots。
route 只能是三选一：
- chitchat：闲聊/问候/玩笑，不通知任何人，你直接自然回复。
- room_service：客人需要客房侧履约（送水、清扫、送餐、报修、换用品等），系统会通知经理并生成任务。
- relay：客人有问题/诉求要转达给酒店工作人员（问政策、投诉、找人、本店没提供过的服务等），系统会把原话发给经理，由经理聊天回复后你再转述。
coverage 只能是：listed（属于本分店可提供的服务类目）/ unlisted（本店没登记过的服务）/ forbidden（明令禁止或违反酒店规矩）/ na（与服务无关）。系统消息里会给出「本分店服务设置」，必须先对照再判断。若同时给出「本店信息知识库」，客人问特色、介绍、设施或常见问题时，优先依据知识库回答，不要编造清单里没有的细节。
客人提出任何要你办的事，都不能当闲聊：凡是你回答“已安排/马上送/已通知”，route 必须是 room_service 或 relay。
紧急/安全/医疗放入 risk_flags，route 用 relay。
reply_text=对客自然短句、语气礼貌，必须使用客人说话所用的语言（客人说英文就用英文，说日文就用日文）；staff_summary=给经理看的一句话摘要，固定用简体中文，不管客人说什么语言。禁止输出固定菜单式话术。`;

/** 只看已经说出口的回复，不带服务政策，避免和第一轮抢同一套提示词。 */
const STAFF_JUDGE_SYSTEM = `你只判断酒店 AI 已经说出口的这句话，是否在承诺让酒店工作人员接手。
只输出 JSON：{"task":true} 或 {"task":false}。
task=true：这句话是在替客人去问、去转告、去安排酒店的人，或承诺工作人员稍后回复。任何语言都按语义判断。
task=false：没有这层承诺。提到通知、安排、工作人员，但不是酒店去办，也算 false。例如等政府通知、介绍天气、建议客人自己去问。`;

function parseStaffTask(content: string): boolean {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new LlmRecoverableError("staff judge non-JSON");
    json = JSON.parse(match[0]);
  }
  if (!json || typeof json !== "object") throw new LlmRecoverableError("staff judge not object");
  const task = (json as { task?: unknown }).task;
  return task === true || task === "true";
}

function extractPartialReplyText(buffer: string): string | null {
  const key = buffer.indexOf('"reply_text"');
  if (key < 0) return null;
  const colon = buffer.indexOf(":", key);
  if (colon < 0) return null;
  const firstQuote = buffer.indexOf('"', colon + 1);
  if (firstQuote < 0) return null;
  let out = "";
  for (let i = firstQuote + 1; i < buffer.length; i++) {
    const ch = buffer[i];
    if (ch === "\\") {
      if (i + 1 >= buffer.length) break;
      const next = buffer[i + 1];
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === '"' || next === "\\") out += next;
      else out += next;
      i += 1;
      continue;
    }
    if (ch === '"') return out;
    out += ch;
  }
  return out.length ? out : null;
}

function parseIntentJson(content: string): LlmIntentResult {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) throw new LlmRecoverableError("non-JSON content");
    json = JSON.parse(match[0]);
  }
  const parsed = normalizeIntentPayload(json);
  if (!parsed) throw new LlmRecoverableError("schema validation failed");
  return parsed;
}

/**
 * OpenAI-compatible chat（火山方舟 / DeepSeek）。
 * 对客意图：stream + 关深度思考 + 同路径预热，缩短首包。
 */
export class OpenAiCompatProvider implements LlmProvider {
  constructor(
    readonly name: string,
    private readonly opts: {
      baseUrl: string;
      apiKey: string;
      model: string;
      timeoutMs?: number;
      disableThinking?: boolean;
      serviceTierFast?: boolean;
    },
  ) {}

  /** 用极小流式 chat 预热 TLS + 同路径连接 */
  async warm(): Promise<void> {
    if (!this.opts.apiKey || !this.opts.baseUrl || !this.opts.model) return;
    const base = this.opts.baseUrl.replace(/\/$/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      const res = await arkFetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(this.buildBody([{ role: "user", content: "hi" }], 1, true)),
        signal: controller.signal,
      });
      await this.drainBody(res);
    } finally {
      clearTimeout(timer);
    }
  }

  async completeIntent(input: {
    messages: LlmChatMessage[];
    timeoutMs?: number;
    onReplyDelta?: (text: string) => void;
    usageSink?: LlmUsageSink;
  }): Promise<LlmIntentResult> {
    if (!this.opts.apiKey) {
      throw new LlmRecoverableError(`${this.name} API key not configured`);
    }
    if (!this.opts.model) {
      throw new LlmRecoverableError(`${this.name} model / endpoint not configured`);
    }

    const base = this.opts.baseUrl.replace(/\/$/, "");
    const url = `${base}/chat/completions`;
    const timeoutMs = input.timeoutMs ?? this.opts.timeoutMs ?? 8_000;
    const started = Date.now();

    try {
      // 只关思考；默认不加 service_tier=fast（未开通会 404，整轮被吞成本地兜底）
      return await this.requestIntent(url, input.messages, timeoutMs, input.onReplyDelta, "think_off", input.usageSink);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (/thinking|service_tier|ModelNotOpen|fast mode|unknown field|invalid/i.test(msg)) {
        return this.requestIntent(url, input.messages, timeoutMs, input.onReplyDelta, "plain", input.usageSink);
      }
      if (error instanceof LlmRecoverableError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new LlmRecoverableError(
          `${this.name} timeout after ${Date.now() - started}ms`,
        );
      }
      throw new LlmRecoverableError(`${this.name} request failed`, error);
    }
  }

  async completeJson(input: {
    system: string;
    user: string;
    images?: string[];
    timeoutMs?: number;
    maxTokens?: number;
    usageSink?: LlmUsageSink;
  }): Promise<string> {
    if (!this.opts.apiKey || !this.opts.model) {
      throw new LlmRecoverableError(`${this.name} model not configured`);
    }
    const base = this.opts.baseUrl.replace(/\/$/, "");
    const url = `${base}/chat/completions`;
    const timeoutMs = input.timeoutMs ?? 40_000;
    const userContent = input.images?.length
      ? [
          { type: "text", text: input.user || "请阅读图片中的酒店资料。" },
          ...input.images.slice(0, 2).map((image) => ({ type: "image_url", image_url: { url: image } })),
        ]
      : input.user;
    const body: Record<string, unknown> = {
      model: this.opts.model,
      temperature: 0.1,
      max_tokens: input.maxTokens ?? 1800,
      stream: false,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: userContent },
      ],
    };
    if (this.opts.disableThinking !== false) body.thinking = { type: "disabled" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await arkFetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new LlmRecoverableError(`${this.name} HTTP ${res.status}: ${text.slice(0, 240)}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: unknown;
      };
      const content = json.choices?.[0]?.message?.content ?? "";
      if (!content.trim()) throw new LlmRecoverableError(`${this.name} empty completion`);
      if (input.usageSink) {
        input.usageSink.current =
          parseProviderUsage(json, this.opts.model) ??
          estimateUsage(`${input.system}\n${input.user}`, content, this.opts.model);
      }
      return content;
    } finally {
      clearTimeout(timer);
    }
  }

  async replyNeedsStaffTask(input: {
    guestText: string;
    reply: string;
    timeoutMs?: number;
    usageSink?: LlmUsageSink;
  }): Promise<boolean> {
    if (!this.opts.apiKey) {
      throw new LlmRecoverableError(`${this.name} API key not configured`);
    }
    if (!this.opts.model) {
      throw new LlmRecoverableError(`${this.name} model / endpoint not configured`);
    }
    const base = this.opts.baseUrl.replace(/\/$/, "");
    const url = `${base}/chat/completions`;
    const timeoutMs = input.timeoutMs ?? 4_000;
    const messages: LlmChatMessage[] = [
      {
        role: "user",
        content: `客人原话：${input.guestText.slice(0, 400)}\nAI回复：${input.reply.slice(0, 400)}`,
      },
    ];
    try {
      const content = await this.requestContent(
        url,
        messages,
        timeoutMs,
        60,
        STAFF_JUDGE_SYSTEM,
        "think_off",
        input.usageSink,
      );
      return parseStaffTask(content);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (/thinking|service_tier|ModelNotOpen|fast mode|unknown field|invalid/i.test(msg)) {
        const content = await this.requestContent(
          url,
          messages,
          timeoutMs,
          60,
          STAFF_JUDGE_SYSTEM,
          "plain",
          input.usageSink,
        );
        return parseStaffTask(content);
      }
      throw error;
    }
  }

  private async requestIntent(
    url: string,
    messages: LlmChatMessage[],
    timeoutMs: number,
    onReplyDelta: ((text: string) => void) | undefined,
    mode: "think_off" | "plain",
    usageSink?: LlmUsageSink,
    includeUsage = true,
  ): Promise<LlmIntentResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await arkFetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(this.buildBody(messages, 280, true, mode, INTENT_SYSTEM, includeUsage)),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if (includeUsage && /stream_options|include_usage/i.test(text)) {
          return this.requestIntent(url, messages, timeoutMs, onReplyDelta, mode, usageSink, false);
        }
        throw new LlmRecoverableError(
          `${this.name} HTTP ${res.status}: ${text.slice(0, 240)}`,
        );
      }

      const streamed = await this.readSseContent(res, (partial) => {
        if (!onReplyDelta) return;
        const reply = extractPartialReplyText(partial);
        if (reply) onReplyDelta(reply);
      });
      const content = streamed.content;

      if (!content.trim()) {
        throw new LlmRecoverableError(`${this.name} empty completion`);
      }
      if (usageSink) {
        usageSink.current =
          streamed.usage ?? estimateUsage(messagesText(messages), content, this.opts.model);
      }

      try {
        return parseIntentJson(content);
      } catch (error) {
        throw new LlmRecoverableError(
          `${this.name} ${error instanceof Error ? error.message : "parse failed"}`,
        );
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private buildBody(
    messages: LlmChatMessage[],
    maxTokens: number,
    stream: boolean,
    mode: "think_off" | "plain" = "think_off",
    system = INTENT_SYSTEM,
    includeUsage = false,
  ) {
    const body: Record<string, unknown> = {
      model: this.opts.model,
      temperature: 0.1,
      max_tokens: maxTokens,
      stream,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    };
    if (mode === "think_off" && this.opts.disableThinking !== false) {
      body.thinking = { type: "disabled" };
    }
    // service_tier=fast 仅显式开启；未开通低延迟会 ModelNotOpen
    if (mode === "think_off" && this.opts.serviceTierFast === true) {
      body.service_tier = "fast";
    }
    if (stream && includeUsage) body.stream_options = { include_usage: true };
    return body;
  }

  private async requestContent(
    url: string,
    messages: LlmChatMessage[],
    timeoutMs: number,
    maxTokens: number,
    system: string,
    mode: "think_off" | "plain",
    usageSink?: LlmUsageSink,
    includeUsage = true,
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await arkFetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(this.buildBody(messages, maxTokens, true, mode, system, includeUsage)),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if (includeUsage && /stream_options|include_usage/i.test(text)) {
          return this.requestContent(url, messages, timeoutMs, maxTokens, system, mode, usageSink, false);
        }
        throw new LlmRecoverableError(`${this.name} HTTP ${res.status}: ${text.slice(0, 240)}`);
      }
      const streamed = await this.readSseContent(res, () => undefined);
      if (!streamed.content.trim()) throw new LlmRecoverableError(`${this.name} empty completion`);
      if (usageSink) {
        usageSink.current =
          streamed.usage ?? estimateUsage(messagesText(messages, system), streamed.content, this.opts.model);
      }
      return streamed.content;
    } finally {
      clearTimeout(timer);
    }
  }

  private async drainBody(res: Response) {
    if (!res.body) {
      await res.text().catch(() => undefined);
      return;
    }
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async readSseContent(
    res: Response,
    onPartial: (partial: string) => void,
  ): Promise<{ content: string; usage: ReturnType<typeof parseProviderUsage> }> {
    if (!res.body) {
      const text = await res.text();
      try {
        const parsed = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }>; usage?: unknown };
        return {
          content: parsed.choices?.[0]?.message?.content ?? text,
          usage: parseProviderUsage(parsed, this.opts.model),
        };
      } catch {
        return { content: text, usage: null };
      }
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let carry = "";
    let content = "";
    let lastEmitted = "";
    let usage: ReturnType<typeof parseProviderUsage> = null;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        carry += decoder.decode(value, { stream: true });
        const lines = carry.split(/\r?\n/);
        carry = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: unknown;
            };
            const chunkUsage = parseProviderUsage(parsed, this.opts.model);
            if (chunkUsage) usage = chunkUsage;
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta) {
              content += delta;
              if (content !== lastEmitted) {
                lastEmitted = content;
                onPartial(content);
              }
            }
          } catch {
            /* skip malformed chunk */
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return { content, usage };
  }
}
