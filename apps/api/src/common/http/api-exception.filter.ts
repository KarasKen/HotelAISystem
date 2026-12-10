import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Response } from "express";
import { ContractValidationError, createApiError, httpStatusForReason } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError, VersionConflictError } from "../persistence/errors";

/**
 * Separates authentication failures (401/ACCOUNT_DISABLED) from business
 * permission errors (403 FORBIDDEN) and validation (422).
 * Never logs passwords or raw tokens.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof ContractValidationError) {
      res.status(httpStatusForReason(exception.apiError.error.code as never)).json(exception.apiError);
      return;
    }

    if (exception instanceof VersionConflictError || exception instanceof PersistenceError) {
      res.status(exception.statusCode).json(exception.apiError);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === "string"
          ? body
          : typeof body === "object" && body && "message" in body
            ? String((body as { message: unknown }).message)
            : exception.message;
      const code =
        status === HttpStatus.UNAUTHORIZED
          ? ErrorReasonCode.UNAUTHENTICATED
          : status === HttpStatus.FORBIDDEN
            ? ErrorReasonCode.FORBIDDEN
            : ErrorReasonCode.INTERNAL_ERROR;
      res.status(status).json(createApiError({ code, message }));
      return;
    }

    this.logger.error(
      `unhandled error: ${exception instanceof Error ? exception.message : "unknown"}`,
    );
    res.status(500).json(
      createApiError({
        code: ErrorReasonCode.INTERNAL_ERROR,
        message: "Internal server error",
      }),
    );
  }
}
