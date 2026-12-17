import { type LlmIntentResult, llmIntentResultSchema, type GuestRoute } from "./llm.types";

function inferRoute(raw: Record<string, unknown>): GuestRoute {
  const route = String(raw.route ?? "");
  if (route === "chitchat" || route === "room_service" || route === "relay") return route;

  const intent = String(raw.intent ?? "").toLowerCase();
  if (/chitchat|闲聊|hello|hi|问候/.test(intent)) return "chitchat";
  if (/delivery|cleaning|dining|repair|room_service|送物|清扫|点餐|报修|客房/.test(intent)) {
    return "room_service";
  }
  if (/relay|handoff|consult|转达|人工|问询|投诉/.test(intent)) return "relay";
  if (/emergency|紧急/.test(intent) || (Array.isArray(raw.risk_flags) && raw.risk_flags.length)) {
    return "relay";
  }
  return "chitchat";
}

/**
 * 归一化模型输出到三分类；保留 reply_text / staff_summary。
 */
export function normalizeIntentPayload(raw: unknown): LlmIntentResult | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Record<string, unknown>;
  const route = inferRoute(src);

  const next: Record<string, unknown> = {
    route,
    intent: typeof src.intent === "string" ? src.intent : route,
    service_code: route === "room_service" ? "guest_service" : null,
    slots:
      src.slots && typeof src.slots === "object" && !Array.isArray(src.slots)
        ? src.slots
        : {},
    missing_slots: Array.isArray(src.missing_slots) ? src.missing_slots : [],
    confidence:
      typeof src.confidence === "number" && !Number.isNaN(src.confidence)
        ? Math.min(1, Math.max(0, src.confidence))
        : 0.7,
    risk_flags: Array.isArray(src.risk_flags) ? src.risk_flags.map(String) : [],
    next_action:
      route === "chitchat" ? "noop" : route === "room_service" ? "create_task" : "notify",
  };

  if (typeof src.reply_text === "string" && src.reply_text.trim()) {
    next.reply_text = src.reply_text.trim();
  }
  if (typeof src.staff_summary === "string" && src.staff_summary.trim()) {
    next.staff_summary = src.staff_summary.trim();
  } else if (typeof src.reply_text === "string") {
    next.staff_summary = src.reply_text.trim().slice(0, 80);
  }

  if (
    src.coverage === "listed" ||
    src.coverage === "unlisted" ||
    src.coverage === "forbidden" ||
    src.coverage === "na"
  ) {
    next.coverage = src.coverage;
  }

  const parsed = llmIntentResultSchema.safeParse(next);
  return parsed.success ? parsed.data : null;
}
