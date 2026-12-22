import { z } from "zod";

/** 对客三分类：闲聊 / 客房服务 / 转达员工 */
export const guestRouteSchema = z.enum(["chitchat", "room_service", "relay"]);
export type GuestRoute = z.infer<typeof guestRouteSchema>;

export const llmIntentResultSchema = z.object({
  route: guestRouteSchema,
  /** 兼容旧字段；主路用 route */
  intent: z.string().optional(),
  service_code: z.string().nullable().optional(),
  slots: z.record(z.unknown()).default({}),
  missing_slots: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
  risk_flags: z.array(z.string()).default([]),
  next_action: z
    .enum(["answer", "ask_missing", "confirm_task", "create_task", "handoff", "noop", "notify"])
    .optional(),
  /** 对客短句 */
  reply_text: z.string().optional(),
  /** 给经理看的一句话摘要 */
  staff_summary: z.string().optional(),
  /** 对照本分店服务设置的结论：listed 在服务类目内 / unlisted 没登记 / forbidden 明令禁止 / na 与服务无关 */
  coverage: z.enum(["listed", "unlisted", "forbidden", "na"]).optional(),
});

export type LlmIntentResult = z.infer<typeof llmIntentResultSchema>;

export interface LlmChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type LlmUsageSink = { current: import("./llm-usage").LlmTokenUsage | null };

export interface LlmProvider {
  readonly name: string;
  completeIntent(input: {
    messages: LlmChatMessage[];
    timeoutMs?: number;
    onReplyDelta?: (text: string) => void;
    usageSink?: LlmUsageSink;
  }): Promise<LlmIntentResult>;
  /** 同一接入点上的小判断：这句已经说出口的回复要不要工作人员接手。 */
  replyNeedsStaffTask(input: {
    guestText: string;
    reply: string;
    timeoutMs?: number;
    usageSink?: LlmUsageSink;
  }): Promise<boolean>;
  /** 通用 JSON 补全（知识图谱等）。images 为 data URL。 */
  completeJson(input: {
    system: string;
    user: string;
    images?: string[];
    timeoutMs?: number;
    maxTokens?: number;
    usageSink?: LlmUsageSink;
  }): Promise<string>;
}

export class LlmRecoverableError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "LlmRecoverableError";
  }
}
