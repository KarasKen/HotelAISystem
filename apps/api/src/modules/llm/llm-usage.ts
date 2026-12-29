import type { LlmChatMessage } from "./llm.types";

export const LLM_USAGE_PURPOSES = ["guest_chat", "staff_judge", "knowledge_graph", "translate", "system_test"] as const;
export type LlmUsagePurpose = (typeof LLM_USAGE_PURPOSES)[number];

export type LlmTokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated: boolean;
  model?: string;
};

export type LlmUsageSink = { current: LlmTokenUsage | null };

/** 调用归属：有 hotelId 才会写入酒店用量账本 */
export type LlmUsageContext = {
  hotelOwnerId?: string | null;
  hotelId?: string | null;
  branchId?: string | null;
  vpAccountId?: string | null;
  aiInstanceId?: string | null;
  aiKind?: string | null;
  aiDisplayName?: string | null;
  branchDisplayName?: string | null;
  purpose: LlmUsagePurpose;
};

export function emptyUsageSink(): LlmUsageSink {
  return { current: null };
}

export function parseProviderUsage(raw: unknown, model?: string): LlmTokenUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const usage = (raw as { usage?: unknown }).usage ?? raw;
  if (!usage || typeof usage !== "object") return null;
  const row = usage as {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
    input_tokens?: unknown;
    output_tokens?: unknown;
  };
  const prompt = asNonNegInt(row.prompt_tokens ?? row.input_tokens);
  const completion = asNonNegInt(row.completion_tokens ?? row.output_tokens);
  const total = asNonNegInt(row.total_tokens);
  if (prompt == null && completion == null && total == null) return null;
  const promptTokens = prompt ?? 0;
  const completionTokens = completion ?? 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: total ?? promptTokens + completionTokens,
    estimated: false,
    ...(model ? { model } : {}),
  };
}

export function estimateUsage(promptText: string, completionText: string, model?: string): LlmTokenUsage {
  const promptTokens = countTokens(promptText);
  const completionTokens = countTokens(completionText);
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    estimated: true,
    ...(model ? { model } : {}),
  };
}

export function messagesText(messages: LlmChatMessage[], extra = ""): string {
  return [...messages.map((m) => m.content), extra].filter(Boolean).join("\n");
}

function countTokens(text: string): number {
  let n = 0;
  for (const ch of text) {
    n += /[\u4e00-\u9fff]/.test(ch) ? 1 : 0.25;
  }
  return Math.max(text.trim() ? 1 : 0, Math.ceil(n));
}

function asNonNegInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    const n = Number(value);
    return n >= 0 ? Math.round(n) : null;
  }
  return null;
}
