import { Injectable, Logger } from "@nestjs/common";
import {
  intentRecognitionResultSchema,
  type IntentRecognitionResult,
} from "@hotel/contracts";
import type { GuestRoute } from "../llm/llm.types";
import { LlmService } from "../llm/llm.service";

export type IntentRecognizeResult = IntentRecognitionResult & {
  route: GuestRoute;
  staff_summary?: string;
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
    onReplyDelta?: (text: string) => void;
  }): Promise<IntentRecognizeResult> {
    const started = Date.now();
    let firstReplyMs: number | undefined;
    const raw = await this.llm.completeIntent([{ role: "user", content: input.text }], {
      onReplyDelta: (text) => {
        if (firstReplyMs === undefined) firstReplyMs = Date.now() - started;
        input.onReplyDelta?.(text);
      },
    });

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
      timing: {
        source: "llm_or_fallback",
        ms,
        ...(firstReplyMs !== undefined ? { first_reply_ms: firstReplyMs } : {}),
      },
    };
  }
}
