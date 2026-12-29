import { z } from "zod";

export const intentRecognitionResultSchema = z.object({
  service_code: z.string().nullable(),
  slots: z.record(z.unknown()),
  missing_slots: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  risk_flags: z.array(z.string()),
  next_action: z.enum([
    "answer",
    "ask_missing",
    "confirm_task",
    "create_task",
    "handoff",
    "noop",
  ]),
  intent: z.string(),
  reply_text: z.string().optional(),
});

export type IntentRecognitionResult = z.infer<typeof intentRecognitionResultSchema>;
