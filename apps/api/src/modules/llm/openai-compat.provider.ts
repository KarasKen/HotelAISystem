import {
  type LlmChatMessage,
  type LlmIntentResult,
  type LlmProvider,
  LlmRecoverableError,
  llmIntentResultSchema,
} from "./llm.types";

const INTENT_SYSTEM = `你是酒店客房服务意图解析器。只输出 JSON，不要 markdown。
字段：intent(consult|delivery|cleaning|dining|repair|handoff|emergency|chitchat|unknown),
service_code(string|null), slots(object), missing_slots(string[]), confidence(0-1),
risk_flags(string[]), next_action(answer|ask_missing|confirm_task|create_task|handoff|noop),
reply_text(string 可选)。
不要编造缺失参数；不确定时放入 missing_slots。紧急/投诉设 risk_flags 并 next_action=handoff。`;

/**
 * OpenAI-compatible chat completions provider (Volcano Ark + DeepSeek).
 */
export class OpenAiCompatProvider implements LlmProvider {
  constructor(
    readonly name: string,
    private readonly opts: {
      baseUrl: string;
      apiKey: string;
      model: string;
      timeoutMs?: number;
    },
  ) {}

  async completeIntent(input: {
    messages: LlmChatMessage[];
    timeoutMs?: number;
  }): Promise<LlmIntentResult> {
    if (!this.opts.apiKey) {
      throw new LlmRecoverableError(`${this.name} API key not configured`);
    }
    if (!this.opts.model) {
      throw new LlmRecoverableError(`${this.name} model / endpoint not configured`);
    }

    const base = this.opts.baseUrl.replace(/\/$/, "");
    const url = `${base}/chat/completions`;
    const timeoutMs = input.timeoutMs ?? this.opts.timeoutMs ?? 12_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.opts.model,
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: INTENT_SYSTEM },
            ...input.messages.map((m) => ({ role: m.role, content: m.content })),
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new LlmRecoverableError(
          `${this.name} HTTP ${res.status}: ${text.slice(0, 200)}`,
        );
      }

      const body = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = body.choices?.[0]?.message?.content;
      if (!content) {
        throw new LlmRecoverableError(`${this.name} empty completion`);
      }

      let json: unknown;
      try {
        json = JSON.parse(content);
      } catch {
        const match = content.match(/\{[\s\S]*\}/);
        if (!match) throw new LlmRecoverableError(`${this.name} non-JSON content`);
        json = JSON.parse(match[0]);
      }

      const parsed = llmIntentResultSchema.safeParse(json);
      if (!parsed.success) {
        throw new LlmRecoverableError(`${this.name} schema validation failed`);
      }
      return parsed.data;
    } catch (error) {
      if (error instanceof LlmRecoverableError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new LlmRecoverableError(`${this.name} timeout`);
      }
      throw new LlmRecoverableError(
        `${this.name} request failed`,
        error,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
