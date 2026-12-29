import { type LlmIntentResult, llmIntentResultSchema } from "./llm.types";

function ok(result: LlmIntentResult): LlmIntentResult | null {
  const parsed = llmIntentResultSchema.safeParse(result);
  return parsed.success ? parsed.data : null;
}

/**
 * 仅用于 mock / 远端失败兜底；不对客主路抢答。
 */
export function matchLocalIntentFastPath(text: string): LlmIntentResult | null {
  const raw = text.trim();
  if (!raw) return null;
  const t = raw.replace(/\s+/g, "");

  if (/救命|着火|漏电|煤气|危险|emergency|投诉|隐私|偷拍/.test(t)) {
    return ok({
      route: "relay",
      intent: "relay",
      service_code: null,
      slots: { guest_text: raw },
      missing_slots: [],
      confidence: 0.95,
      risk_flags: [/救命|着火|漏电|煤气|危险/.test(t) ? "emergency" : "complaint"],
      next_action: "notify",
      reply_text: "好的，我马上帮您转告值班经理。",
      staff_summary: raw,
    });
  }
  if (/送\d*瓶?水|送水|毛巾|拖鞋|清扫|打扫|保洁|维修|坏了|报修|点餐|送餐|饿了/.test(t)) {
    return ok({
      route: "room_service",
      intent: "room_service",
      service_code: "guest_service",
      slots: { guest_text: raw },
      missing_slots: [],
      confidence: 0.85,
      risk_flags: [],
      next_action: "create_task",
      reply_text: "好的，我这就安排，并通知经理。",
      staff_summary: raw,
    });
  }
  if (/^(你好|您好|在吗|嗨|hi|hello)[.!！。啊呀]?$/i.test(raw)) {
    return ok({
      route: "chitchat",
      intent: "chitchat",
      service_code: null,
      slots: {},
      missing_slots: [],
      confidence: 0.9,
      risk_flags: [],
      next_action: "noop",
      reply_text: "您好，我在呢。需要客房服务或要我帮您转告经理，直接说就好。",
    });
  }
  return null;
}

/** 远端超时/失败时的即时兜底 */
export function softLocalClarify(text: string): LlmIntentResult {
  return (
    matchLocalIntentFastPath(text) ??
    ok({
      route: "relay",
      intent: "relay",
      service_code: null,
      slots: { guest_text: text },
      missing_slots: [],
      confidence: 0.4,
      risk_flags: [],
      next_action: "notify",
      reply_text: "我先帮您记下来并转告经理，请稍候。",
      staff_summary: text.slice(0, 120),
    })!
  );
}
