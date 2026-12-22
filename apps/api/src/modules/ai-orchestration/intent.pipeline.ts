import { Injectable, Logger } from "@nestjs/common";
import {
  intentRecognitionResultSchema,
  type IntentRecognitionResult,
} from "@hotel/contracts";
import type { GuestRoute } from "../llm/llm.types";
import { LlmService } from "../llm/llm.service";
import type { LlmUsageContext } from "../llm/llm-usage";

export type IntentRecognizeResult = IntentRecognitionResult & {
  route: GuestRoute;
  staff_summary?: string;
  /** 对照本分店服务设置的结论（模型没给时为 undefined） */
  coverage?: "listed" | "unlisted" | "forbidden" | "na";
  timing: { source: "llm_or_fallback"; ms: number; first_reply_ms?: number };
};

@Injectable()
export class IntentPipeline {
  private readonly logger = new Logger(IntentPipeline.name);

  constructor(private readonly llm: LlmService) {}

  /**
   * 对客只判三类：chitchat / room_service / relay。不再依赖酒店自建服务类目。
   */
  async recognize(input: {
    hotel_id: string;
    text: string;
    prior_slots?: Record<string, unknown>;
    /** 本分店服务类目 / 禁止类目 / 酒店规矩（作为系统消息交给模型） */
    policy_context?: string;
    onReplyDelta?: (text: string) => void;
    usage?: LlmUsageContext;
  }): Promise<IntentRecognizeResult> {
    const started = Date.now();
    let firstReplyMs: number | undefined;
    const raw = await this.llm.completeIntent(
      [
        ...(input.policy_context ? [{ role: "system" as const, content: input.policy_context }] : []),
        { role: "user" as const, content: input.text },
      ],
      {
      onReplyDelta: (text) => {
        if (firstReplyMs === undefined) firstReplyMs = Date.now() - started;
        input.onReplyDelta?.(text);
      },
      ...(input.usage ? { usage: input.usage } : {}),
      },
    );

    const route = raw.route;
    const slots = {
      ...(input.prior_slots ?? {}),
      ...raw.slots,
      guest_text: input.text,
    };

    const ms = Date.now() - started;
    this.logger.log(
      `intent route=${route} ms=${ms} first_reply_ms=${firstReplyMs ?? "-"} text=${input.text.slice(0, 40)}`,
    );

    const parsed = intentRecognitionResultSchema.parse({
      intent: route,
      service_code: route === "room_service" ? "guest_service" : null,
      slots,
      missing_slots: [],
      confidence: raw.confidence,
      risk_flags: raw.risk_flags,
      next_action:
        route === "chitchat" ? "noop" : route === "room_service" ? "create_task" : "handoff",
      ...(raw.reply_text !== undefined ? { reply_text: raw.reply_text } : {}),
    });

    return {
      ...parsed,
      route,
      ...(raw.staff_summary ? { staff_summary: raw.staff_summary } : {}),
      ...(raw.coverage ? { coverage: raw.coverage } : {}),
      timing: {
        source: "llm_or_fallback",
        ms,
        ...(firstReplyMs !== undefined ? { first_reply_ms: firstReplyMs } : {}),
      },
    };
  }
}
