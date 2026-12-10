import { z } from "zod";

/** Structured intent result — models must not write task tables directly. */
export const llmIntentResultSchema = z.object({
  intent: z.enum([
    "consult",
    "delivery",
    "cleaning",
    "dining",
    "repair",
    "handoff",
    "emergency",
    "chitchat",
    "unknown",
  ]),
  service_code: z.string().nullable(),
  slots: z.record(z.unknown()).default({}),
  missing_slots: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
  risk_flags: z.array(z.string()).default([]),
  next_action: z.enum([
    "answer",
    "ask_missing",
    "confirm_task",
    "create_task",
    "handoff",
    "noop",
  ]),
  reply_text: z.string().optional(),
});

export type LlmIntentResult = z.infer<typeof llmIntentResultSchema>;

export interface LlmChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmProvider {
  readonly name: string;
  completeIntent(input: {
    messages: LlmChatMessage[];
    timeoutMs?: number;
  }): Promise<LlmIntentResult>;
}

export class LlmRecoverableError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "LlmRecoverableError";
  }
}
