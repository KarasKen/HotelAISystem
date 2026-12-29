import { z } from "zod";
import { idSchema, isoDateTimeSchema } from "./common.js";

export const realtimeEventSchema = z.object({
  event_id: idSchema,
  type: z.enum([
    "task.created",
    "task.status",
    "task.sla",
    "notification",
    "device.status",
    "chat.message",
  ]),
  occurred_at: isoDateTimeSchema,
  hotel_id: idSchema.optional(),
  branch_id: idSchema.optional(),
  created_by_admin_id: idSchema.nullable().optional(),
  task_id: idSchema.optional(),
  task_version: z.number().int().positive().optional(),
  conversation_id: idSchema.optional(),
  department_id: idSchema.nullable().optional(),
  payload: z.record(z.unknown()),
});

export type RealtimeEventDto = z.infer<typeof realtimeEventSchema>;
