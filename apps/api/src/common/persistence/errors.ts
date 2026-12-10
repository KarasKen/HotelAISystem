import { createApiError, httpStatusForReason } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";

export class VersionConflictError extends Error {
  readonly statusCode = httpStatusForReason(ErrorReasonCode.VERSION_CONFLICT);
  readonly apiError;

  constructor(entity: string, id: string, expectedVersion: number) {
    super(`Version conflict on ${entity} ${id} (expected version ${expectedVersion})`);
    this.name = "VersionConflictError";
    this.apiError = createApiError({
      code: ErrorReasonCode.VERSION_CONFLICT,
      message: this.message,
      details: { entity, id, expected_version: expectedVersion },
    });
  }
}

export class PersistenceError extends Error {
  readonly statusCode: number;
  readonly apiError;

  constructor(
    code: (typeof ErrorReasonCode)[keyof typeof ErrorReasonCode],
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "PersistenceError";
    this.statusCode = httpStatusForReason(code);
    this.apiError =
      details === undefined
        ? createApiError({ code, message })
        : createApiError({ code, message, details });
  }
}
