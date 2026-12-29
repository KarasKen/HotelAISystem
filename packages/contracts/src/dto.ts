import { z } from "zod";
import { idSchema, isoDateTimeSchema } from "./common.js";
import {
  accountRoleSchema,
  accountStatusSchema,
  conversationTypeSchema,
  messageActionSchema,
  messageSenderTypeSchema,
  sensitiveCapabilitySchema,
  serviceCodeSchema,
  taskActionSchema,
  taskChannelSchema,
  taskPrioritySchema,
  taskStatusSchema,
} from "./enums.js";

const scopeFields = {
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema,
};

export const hotelOwnerAccountSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  status: accountStatusSchema,
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const hotelBranchSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  ...scopeFields,
  status: accountStatusSchema,
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const accountSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema.nullable(),
  role: accountRoleSchema,
  created_by_admin_id: idSchema.nullable(),
  status: accountStatusSchema,
  department_id: idSchema.nullable(),
  capabilities: z.array(sensitiveCapabilitySchema),
  session_version: z.number().int().nonnegative(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const roomSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  ...scopeFields,
  room_number: z.string().min(1),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const padDeviceSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  ...scopeFields,
  device_code: z.string().min(1),
  room_id: idSchema.nullable(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const aiInstanceSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  ...scopeFields,
  created_by_admin_id: idSchema,
  role: z.literal("ai"),
  persona_version_id: idSchema.nullable(),
  knowledge_version_id: idSchema.nullable(),
  skill_version_id: idSchema.nullable(),
  room_id: idSchema.nullable(),
  status: accountStatusSchema,
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const staySchema = z.object({
  id: idSchema,
  ...scopeFields,
  room_id: idSchema,
  check_in_at: isoDateTimeSchema,
  check_out_at: isoDateTimeSchema.nullable(),
  status: z.enum(["active", "checked_out", "cancelled"]),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const guestBindingSchema = z.object({
  id: idSchema,
  ...scopeFields,
  stay_id: idSchema,
  guest_account_id: idSchema,
  room_id: idSchema,
  bound_at: isoDateTimeSchema,
  unbound_at: isoDateTimeSchema.nullable(),
  created_at: isoDateTimeSchema,
});

export const contactSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  ...scopeFields,
  account_id: idSchema.nullable(),
  ai_instance_id: idSchema.nullable(),
  role: accountRoleSchema,
  created_by_admin_id: idSchema.nullable(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const conversationSchema = z.object({
  id: idSchema,
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema,
  type: conversationTypeSchema,
  created_by_admin_id: idSchema.nullable(),
  stay_id: idSchema.nullable(),
  last_message_at: isoDateTimeSchema.nullable(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const conversationMemberSchema = z.object({
  conversation_id: idSchema,
  account_id: idSchema,
  unread_count: z.number().int().nonnegative(),
  last_read_message_id: idSchema.nullable(),
  can_send: z.boolean(),
  joined_at: isoDateTimeSchema,
});

export const messageSchema = z.object({
  id: idSchema,
  conversation_id: idSchema,
  ...scopeFields,
  sender_type: messageSenderTypeSchema,
  sender_account_id: idSchema.nullable(),
  receiver_account_id: idSchema.nullable(),
  client_message_id: z.string().min(1),
  action: messageActionSchema,
  body: z.string(),
  created_at: isoDateTimeSchema,
});

export const serviceItemSchema = z.object({
  id: idSchema,
  display_name: z.string().min(1),
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema.nullable(),
  code: serviceCodeSchema,
  department_id: idSchema.nullable(),
  config_version_id: idSchema.nullable(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const taskSchema = z.object({
  id: idSchema,
  ...scopeFields,
  source_ai_created_by_admin_id: idSchema.nullable(),
  source_ai_instance_id: idSchema.nullable(),
  service_item_id: idSchema,
  service_code: serviceCodeSchema,
  status: taskStatusSchema,
  channel: taskChannelSchema,
  priority: taskPrioritySchema,
  room_id: idSchema.nullable(),
  stay_id: idSchema.nullable(),
  assignee_id: idSchema.nullable(),
  department_id: idSchema.nullable(),
  version: z.number().int().positive(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
});

export const taskEventSchema = z.object({
  id: idSchema,
  task_id: idSchema,
  ...scopeFields,
  from_status: taskStatusSchema.nullable(),
  to_status: taskStatusSchema,
  action: taskActionSchema,
  actor_account_id: idSchema.nullable(),
  reason_code: z.string().nullable(),
  reason_text: z.string().nullable(),
  created_at: isoDateTimeSchema,
});

export const notificationSchema = z.object({
  id: idSchema,
  ...scopeFields,
  recipient_account_id: idSchema,
  title: z.string().min(1),
  body: z.string(),
  task_id: idSchema.nullable(),
  conversation_id: idSchema.nullable(),
  read_at: isoDateTimeSchema.nullable(),
  created_at: isoDateTimeSchema,
});

/** Request DTOs with runtime validation for write paths */

export const createConversationRequestSchema = z.object({
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema,
  type: conversationTypeSchema,
  created_by_admin_id: idSchema.nullable().optional(),
  stay_id: idSchema.nullable().optional(),
  member_account_ids: z.array(idSchema).min(1),
});

export const sendMessageRequestSchema = z.object({
  conversation_id: idSchema,
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema,
  sender_type: messageSenderTypeSchema,
  sender_account_id: idSchema.nullable(),
  receiver_account_id: idSchema.nullable().optional(),
  client_message_id: z.string().min(1),
  action: messageActionSchema,
  body: z.string().min(1),
});

export const applyTaskActionRequestSchema = z.object({
  task_id: idSchema,
  action: taskActionSchema,
  expected_version: z.number().int().positive(),
  reason_code: z.string().min(1).optional(),
  reason_text: z.string().min(1).optional(),
  assignee_id: idSchema.optional(),
  department_id: idSchema.optional(),
});

export const branchScopedQuerySchema = z.object({
  hotel_owner_id: idSchema,
  hotel_id: idSchema,
  branch_id: idSchema,
  created_by_admin_id: idSchema.optional(),
});

export type HotelOwnerAccountDto = z.infer<typeof hotelOwnerAccountSchema>;
export type HotelBranchDto = z.infer<typeof hotelBranchSchema>;
export type AccountDto = z.infer<typeof accountSchema>;
export type RoomDto = z.infer<typeof roomSchema>;
export type PadDeviceDto = z.infer<typeof padDeviceSchema>;
export type AIInstanceDto = z.infer<typeof aiInstanceSchema>;
export type StayDto = z.infer<typeof staySchema>;
export type GuestBindingDto = z.infer<typeof guestBindingSchema>;
export type ContactDto = z.infer<typeof contactSchema>;
export type ConversationDto = z.infer<typeof conversationSchema>;
export type ConversationMemberDto = z.infer<typeof conversationMemberSchema>;
export type MessageDto = z.infer<typeof messageSchema>;
export type ServiceItemDto = z.infer<typeof serviceItemSchema>;
export type TaskDto = z.infer<typeof taskSchema>;
export type TaskEventDto = z.infer<typeof taskEventSchema>;
export type NotificationDto = z.infer<typeof notificationSchema>;
export type CreateConversationRequest = z.infer<typeof createConversationRequestSchema>;
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;
export type ApplyTaskActionRequest = z.infer<typeof applyTaskActionRequestSchema>;
export type BranchScopedQuery = z.infer<typeof branchScopedQuerySchema>;
