import { Injectable } from "@nestjs/common";
import {
  intentRecognitionResultSchema,
  type IntentRecognitionResult,
} from "@hotel/contracts";
import { LlmService } from "../llm/llm.service";
import {
  ServiceCatalogService,
  type ServiceRules,
} from "../service-catalog/service-catalog.service";

@Injectable()
export class IntentPipeline {
  constructor(
    private readonly llm: LlmService,
    private readonly catalog: ServiceCatalogService,
  ) {}

  /**
   * C015: intent + slot extraction. Never guesses missing params.
   */
  async recognize(input: {
    hotel_id: string;
    text: string;
    prior_slots?: Record<string, unknown>;
  }): Promise<IntentRecognitionResult> {
    const raw = await this.llm.completeIntent([{ role: "user", content: input.text }]);
    const slots = { ...(input.prior_slots ?? {}), ...raw.slots };

    let missing = [...raw.missing_slots];
    let nextAction = raw.next_action;
    let reply = raw.reply_text;

    if (raw.service_code) {
      const snapshot = await this.catalog.getPublishedSnapshot(
        input.hotel_id,
        raw.service_code,
      );
      if (snapshot?.rules) {
        const rules = snapshot.rules as unknown as ServiceRules;
        const check = this.catalog.validateParamsAgainstItem(rules, slots);
        if (!check.ok) {
          // Only ask for truly missing — drop already provided
          missing = check.missing.filter((key) => slots[key] === undefined || slots[key] === "");
          if (missing.length) {
            nextAction = "ask_missing";
            reply = `还需要补充：${missing.join("、")}`;
          } else {
            missing = [];
            nextAction =
              rules.confirm_strategy === "none" ? "create_task" : "confirm_task";
          }
        } else {
          missing = [];
          nextAction =
            rules.confirm_strategy === "none" ? "create_task" : "confirm_task";
        }
      }
    }

    // Low confidence → clarify / handoff, never invent slots
    if (raw.confidence < 0.55 && nextAction !== "handoff") {
      nextAction = "ask_missing";
      reply = reply ?? "我还不太确定，可以再说具体一些吗？";
    }

    const result = {
      intent: raw.intent,
      service_code: raw.service_code,
      slots,
      missing_slots: missing,
      confidence: raw.confidence,
      risk_flags: raw.risk_flags,
      next_action: nextAction,
      ...(reply !== undefined ? { reply_text: reply } : {}),
    };

    return intentRecognitionResultSchema.parse(result);
  }
}
