import { matchLocalIntentFastPath } from "./local-intent-fastpath";
import { estimateUsage, messagesText, type LlmUsageSink } from "./llm-usage";
import {
  type LlmChatMessage,
  type LlmIntentResult,
  type LlmProvider,
  llmIntentResultSchema,
  LlmRecoverableError,
} from "./llm.types";

/**
 * Deterministic mock for local/dev when no real model is configured (C014 DoD).
 */
export class MockLlmProvider implements LlmProvider {
  readonly name = "mock";

  async completeIntent(input: {
    messages: LlmChatMessage[];
    timeoutMs?: number;
    onReplyDelta?: (text: string) => void;
    usageSink?: LlmUsageSink;
  }): Promise<LlmIntentResult> {
    const last = [...input.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const fast = matchLocalIntentFastPath(last);
    if (fast) {
      if (fast.reply_text) input.onReplyDelta?.(fast.reply_text);
      if (input.usageSink) input.usageSink.current = estimateUsage(messagesText(input.messages), fast.reply_text ?? "", "mock");
      return fast;
    }

    const result: LlmIntentResult = {
      route: "chitchat",
      intent: "chitchat",
      service_code: null,
      slots: {},
      missing_slots: [],
      confidence: 0.55,
      risk_flags: [],
      next_action: "noop",
      reply_text: "我在呢，您说。",
    };

    const parsed = llmIntentResultSchema.safeParse(result);
    if (!parsed.success) {
      throw new LlmRecoverableError("Mock provider produced invalid schema");
    }
    if (parsed.data.reply_text) input.onReplyDelta?.(parsed.data.reply_text);
    if (input.usageSink) {
      input.usageSink.current = estimateUsage(messagesText(input.messages), parsed.data.reply_text ?? "", "mock");
    }
    return parsed.data;
  }

  async replyNeedsStaffTask(input?: { guestText?: string; reply?: string; usageSink?: LlmUsageSink }): Promise<boolean> {
    if (input?.usageSink) {
      input.usageSink.current = estimateUsage(`${input.guestText ?? ""}\n${input.reply ?? ""}`, "false", "mock");
    }
    return false;
  }

  async completeJson(input: { user: string; images?: string[]; usageSink?: LlmUsageSink }): Promise<string> {
    const bits = input.user
      .split(/[。！？\n]/)
      .map((line) => line.replace(/^请整理下面的酒店资料：/, "").trim())
      .filter((line) => line.length >= 4)
      .slice(0, 8);
    const facts = bits.length
      ? bits.map((line) => ({ subject: "本店", predicate: "资料", object: line.slice(0, 180), note: "" }))
      : input.images?.length
        ? [{ subject: "本店", predicate: "图片资料", object: "已收到图片，待接入视觉模型后细化", note: "" }]
        : [];
    const raw = JSON.stringify({ facts });
    if (input.usageSink) input.usageSink.current = estimateUsage(input.user, raw, "mock");
    return raw;
  }
}
