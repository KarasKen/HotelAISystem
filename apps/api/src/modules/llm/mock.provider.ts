import { matchLocalIntentFastPath } from "./local-intent-fastpath";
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
  }): Promise<LlmIntentResult> {
    const last = [...input.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const fast = matchLocalIntentFastPath(last);
    if (fast) {
      if (fast.reply_text) input.onReplyDelta?.(fast.reply_text);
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
    return parsed.data;
  }

  async replyNeedsStaffTask(): Promise<boolean> {
    return false;
  }
}
