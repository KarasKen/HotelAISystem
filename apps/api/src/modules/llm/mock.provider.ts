import {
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
    messages: Array<{ role: string; content: string }>;
    timeoutMs?: number;
  }): Promise<LlmIntentResult> {
    const last = [...input.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const text = last.toLowerCase();

    let result: LlmIntentResult;
    if (/救命|着火|漏电|煤气|危险|emergency/.test(text)) {
      result = {
        intent: "emergency",
        service_code: null,
        slots: {},
        missing_slots: [],
        confidence: 0.99,
        risk_flags: ["emergency"],
        next_action: "handoff",
        reply_text: "已为您转接人工紧急处理。",
      };
    } else if (/投诉|隐私|偷拍/.test(text)) {
      result = {
        intent: "handoff",
        service_code: null,
        slots: {},
        missing_slots: [],
        confidence: 0.9,
        risk_flags: ["complaint"],
        next_action: "handoff",
        reply_text: "已为您转接人工客服。",
      };
    } else if (/送水|毛巾|拖鞋|送物/.test(text)) {
      result = {
        intent: "delivery",
        service_code: "delivery",
        slots: { item: text.includes("水") ? "矿泉水" : "日用品" },
        missing_slots: ["quantity"],
        confidence: 0.85,
        risk_flags: [],
        next_action: "ask_missing",
        reply_text: "请问需要几份？",
      };
    } else if (/清扫|打扫|保洁/.test(text)) {
      result = {
        intent: "cleaning",
        service_code: "cleaning",
        slots: {},
        missing_slots: ["preferred_time"],
        confidence: 0.8,
        risk_flags: [],
        next_action: "ask_missing",
        reply_text: "请问希望什么时间安排清扫？",
      };
    } else if (/维修|坏了|空调|电视/.test(text)) {
      result = {
        intent: "repair",
        service_code: "repair",
        slots: {},
        missing_slots: ["symptom"],
        confidence: 0.8,
        risk_flags: [],
        next_action: "ask_missing",
        reply_text: "请问具体故障现象是什么？",
      };
    } else if (/餐厅|外卖|点餐/.test(text)) {
      result = {
        intent: "dining",
        service_code: "dining",
        slots: {},
        missing_slots: ["dish"],
        confidence: 0.75,
        risk_flags: [],
        next_action: "ask_missing",
        reply_text: "请问想点什么？",
      };
    } else if (/wifi|早餐|退房|电梯|停车场/.test(text)) {
      result = {
        intent: "consult",
        service_code: "question",
        slots: { topic: text },
        missing_slots: [],
        confidence: 0.7,
        risk_flags: [],
        next_action: "answer",
        reply_text: undefined,
      };
    } else {
      result = {
        intent: "unknown",
        service_code: null,
        slots: {},
        missing_slots: [],
        confidence: 0.4,
        risk_flags: [],
        next_action: "ask_missing",
        reply_text: "抱歉，我没完全理解，可以再说具体一些吗？",
      };
    }

    const parsed = llmIntentResultSchema.safeParse(result);
    if (!parsed.success) {
      throw new LlmRecoverableError("Mock provider produced invalid schema");
    }
    return parsed.data;
  }
}
