import { z } from "zod";
import {
  AccountRole,
  AccountStatus,
  ConversationType,
  ErrorReasonCode,
  MessageAction,
  MessageSenderType,
  ServiceCode,
  SensitiveCapability,
  TaskAction,
  TaskChannel,
  TaskPriority,
  TaskStatus,
} from "@hotel/domain";

function enumSchema<T extends Record<string, string>>(values: T) {
  return z.enum(Object.values(values) as [string, ...string[]]);
}

export const accountRoleSchema = enumSchema(AccountRole);
export const accountStatusSchema = enumSchema(AccountStatus);
export const conversationTypeSchema = enumSchema(ConversationType);
export const messageSenderTypeSchema = enumSchema(MessageSenderType);
export const messageActionSchema = enumSchema(MessageAction);
export const taskStatusSchema = enumSchema(TaskStatus);
export const taskChannelSchema = enumSchema(TaskChannel);
export const taskPrioritySchema = enumSchema(TaskPriority);
export const taskActionSchema = enumSchema(TaskAction);
export const serviceCodeSchema = enumSchema(ServiceCode);
export const errorReasonCodeSchema = enumSchema(ErrorReasonCode);
export const sensitiveCapabilitySchema = enumSchema(SensitiveCapability);

export type AccountRoleDto = z.infer<typeof accountRoleSchema>;
export type ConversationTypeDto = z.infer<typeof conversationTypeSchema>;
export type TaskStatusDto = z.infer<typeof taskStatusSchema>;
export type MessageActionDto = z.infer<typeof messageActionSchema>;
