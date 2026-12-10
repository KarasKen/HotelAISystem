import { z } from "zod";
import { ErrorReasonCode } from "@hotel/domain";
import { isoDateTimeSchema } from "./common.js";
import { errorReasonCodeSchema } from "./enums.js";

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorReasonCodeSchema,
    message: z.string().min(1),
    request_id: z.string().min(1).optional(),
    details: z.record(z.unknown()).optional(),
    timestamp: isoDateTimeSchema,
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;

export function createApiError(input: {
  code: z.infer<typeof errorReasonCodeSchema>;
  message: string;
  request_id?: string;
  details?: Record<string, unknown>;
  timestamp?: string;
}): ApiError {
  const error: ApiError["error"] = {
    code: input.code,
    message: input.message,
    timestamp: input.timestamp ?? new Date().toISOString(),
  };
  if (input.request_id !== undefined) {
    error.request_id = input.request_id;
  }
  if (input.details !== undefined) {
    error.details = input.details;
  }
  return { error };
}

/** Map reason codes to typical HTTP status for Nest / clients. */
export function httpStatusForReason(code: z.infer<typeof errorReasonCodeSchema>): number {
  switch (code) {
    case ErrorReasonCode.UNAUTHENTICATED:
      return 401;
    case ErrorReasonCode.FORBIDDEN:
    case ErrorReasonCode.SENSITIVE_DATA_DENIED:
    case ErrorReasonCode.ACCOUNT_DISABLED:
      return 403;
    case ErrorReasonCode.NOT_FOUND:
      return 404;
    case ErrorReasonCode.CONFLICT:
    case ErrorReasonCode.VERSION_CONFLICT:
    case ErrorReasonCode.INVALID_TASK_TRANSITION:
    case ErrorReasonCode.IDEMPOTENCY_REPLAY:
      return 409;
    case ErrorReasonCode.VALIDATION_FAILED:
    case ErrorReasonCode.INVALID_ROLE:
    case ErrorReasonCode.INVALID_BRANCH_SCOPE:
    case ErrorReasonCode.INVALID_CONVERSATION_TYPE:
    case ErrorReasonCode.INVALID_MESSAGE_ACTION:
    case ErrorReasonCode.INVALID_TASK_STATUS:
      return 422;
    case ErrorReasonCode.RATE_LIMITED:
      return 429;
    case ErrorReasonCode.DEPENDENCY_UNAVAILABLE:
      return 503;
    case ErrorReasonCode.INTERNAL_ERROR:
    default:
      return 500;
  }
}
