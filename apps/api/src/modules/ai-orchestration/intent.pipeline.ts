import { Injectable, Logger } from "@nestjs/common";
import {
  intentRecognitionResultSchema,
  type IntentRecognitionResult,
} from "@hotel/contracts";
import type { GuestRoute } from "../llm/llm.types";
import { LlmService } from "../llm/llm.service";
import type { LlmUsageContext } from "../llm/llm-usage";
import { currentUiLocale } from "../translate/locale";
import { detectSpokenLocale } from "../translate/spoken-locale";
import { TranslateService } from "../translate/translate.service";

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

  constructor(
    private readonly llm: LlmService,
    private readonly translate: TranslateService,
  ) {}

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
    // 客人只说「OK」「2」这类看不出语言的话时，按客人界面语言回复
    const locale = currentUiLocale();
    const raw = await this.llm.completeIntent(
      [
        ...(locale
          ? [{ role: "system" as const, content: `客人当前界面语言代码：${locale}。客人这句话看不出语言时，reply_text 用这个语言。` }]
          : []),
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

    // 对客回复跟客人这句话的语言走；看不出语言时才用界面语言。不要先流式中文再翻成界面语。
    if (parsed.reply_text && input.usage) {
      const spoken = detectSpokenLocale(input.text, locale);
      parsed.reply_text = await this.translate.one(
        parsed.reply_text,
        input.usage,
        spoken ?? locale,
      );
    }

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
