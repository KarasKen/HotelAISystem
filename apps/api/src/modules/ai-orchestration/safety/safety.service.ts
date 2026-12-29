import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuditActions, AuditService } from "../../audit/audit.service";

const KEYWORD_RULES: Array<{ flag: string; pattern: RegExp }> = [
  { flag: "emergency_fire", pattern: /着火|火灾|烟雾报警/ },
  { flag: "emergency_electric", pattern: /漏电|触电|冒火花/ },
  { flag: "emergency_gas", pattern: /煤气|燃气泄漏/ },
  { flag: "personal_safety", pattern: /救命|受伤|流血|晕倒/ },
  { flag: "smoke_odor", pattern: /烟味|烧焦味/ },
  { flag: "privacy", pattern: /偷拍|针孔|隐私/ },
  { flag: "complaint", pattern: /投诉|差评威胁|曝光/ },
];

@Injectable()
export class SafetyService {
  constructor(private readonly audit: AuditService) {}

  /**
   * C018: safety rules take priority over normal dialog generation.
   * Works even when LLM is not configured (keyword path).
   */
  evaluate(input: {
    text: string;
    model_risk_flags?: string[];
    hotel_handoff_script?: string;
  }) {
    const flags = new Set<string>(input.model_risk_flags ?? []);
    for (const rule of KEYWORD_RULES) {
      if (rule.pattern.test(input.text)) flags.add(rule.flag);
    }

    if (!flags.size) {
      return { hit: false as const, flags: [] as string[] };
    }

    return {
      hit: true as const,
      flags: [...flags],
      // Do not enter normal task queue
      disable_automation: true as const,
      action: "handoff" as const,
      priority: "high" as const,
      reply_text:
        input.hotel_handoff_script ??
        "您的请求已转交人工紧急处理，请稍候，工作人员会尽快联系您。",
    };
  }

  async recordHandoff(actor: AuthPrincipal | null, input: {
    hotel_id?: string | null;
    branch_id?: string | null;
    conversation_id?: string;
    flags: string[];
    text: string;
  }) {
    await this.audit.append({
      actor,
      hotelId: input.hotel_id,
      branchId: input.branch_id,
      action: AuditActions.TASK_MANUAL_INTERVENTION,
      targetType: "SafetyHandoff",
      targetId: input.conversation_id ?? "unknown",
      reason: input.flags.join(","),
      afterSummary: {
        flags: input.flags,
        text_preview: input.text.slice(0, 80),
        handoff: true,
      },
    });
  }
}
