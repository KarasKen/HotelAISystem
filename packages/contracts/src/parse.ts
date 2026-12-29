import type { ZodSchema } from "zod";
import { ErrorReasonCode } from "@hotel/domain";
import { createApiError } from "./errors.js";
import {
  accountRoleSchema,
  conversationTypeSchema,
  messageActionSchema,
  taskStatusSchema,
} from "./enums.js";
import { branchScopedQuerySchema } from "./dto.js";

export class ContractValidationError extends Error {
  readonly apiError;

  constructor(
    code: (typeof ErrorReasonCode)[keyof typeof ErrorReasonCode],
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ContractValidationError";
    this.apiError =
      details === undefined
        ? createApiError({ code, message })
        : createApiError({ code, message, details });
  }
}

export function parseContract<T>(schema: ZodSchema<T>, input: unknown, message = "Validation failed"): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ContractValidationError(ErrorReasonCode.VALIDATION_FAILED, message, {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }
  return result.data;
}

/** Reject unknown roles before they reach business services. */
export function parseAccountRole(input: unknown) {
  const result = accountRoleSchema.safeParse(input);
  if (!result.success) {
    throw new ContractValidationError(
      ErrorReasonCode.INVALID_ROLE,
      "Illegal account role",
      { value: input },
    );
  }
  return result.data;
}

export function parseConversationType(input: unknown) {
  const result = conversationTypeSchema.safeParse(input);
  if (!result.success) {
    throw new ContractValidationError(
      ErrorReasonCode.INVALID_CONVERSATION_TYPE,
      "Illegal conversation type",
      { value: input },
    );
  }
  return result.data;
}

export function parseMessageAction(input: unknown) {
  const result = messageActionSchema.safeParse(input);
  if (!result.success) {
    throw new ContractValidationError(
      ErrorReasonCode.INVALID_MESSAGE_ACTION,
      "Illegal message action",
      { value: input },
    );
  }
  return result.data;
}

export function parseTaskStatus(input: unknown) {
  const result = taskStatusSchema.safeParse(input);
  if (!result.success) {
    throw new ContractValidationError(
      ErrorReasonCode.INVALID_TASK_STATUS,
      "Illegal task status",
      { value: input },
    );
  }
  return result.data;
}

/**
 * Branch scope must include hotel_owner_id + hotel_id + branch_id.
 * A lone branch_id is never enough for admin authority (C006).
 */
export function parseBranchScope(input: unknown) {
  const result = branchScopedQuerySchema.safeParse(input);
  if (!result.success) {
    throw new ContractValidationError(
      ErrorReasonCode.INVALID_BRANCH_SCOPE,
      "Illegal branch ownership scope",
      {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    );
  }
  return result.data;
}
