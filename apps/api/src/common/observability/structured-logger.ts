import { Logger } from "@nestjs/common";
import { getRequestId, requestContext } from "./request-context";

const SENSITIVE_KEYS = new Set([
  "password",
  "token",
  "access_token",
  "refresh_token",
  "restricted_token",
  "device_credential",
  "authorization",
  "points_balance",
  "money_balance_cents",
  "money_balance",
  "body",
  "message_body",
]);

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k) || k.toLowerCase().includes("password") || k.toLowerCase().includes("token")) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redact(v);
      }
    }
    return out;
  }
  return value;
}

export class StructuredLogger {
  private readonly logger: Logger;
  constructor(context: string) {
    this.logger = new Logger(context);
  }

  info(message: string, fields: Record<string, unknown> = {}) {
    this.logger.log(JSON.stringify(this.enrich(message, fields)));
  }

  warn(message: string, fields: Record<string, unknown> = {}) {
    this.logger.warn(JSON.stringify(this.enrich(message, fields)));
  }

  error(message: string, fields: Record<string, unknown> = {}) {
    this.logger.error(JSON.stringify(this.enrich(message, fields)));
  }

  private enrich(message: string, fields: Record<string, unknown>) {
    const ctx = requestContext.getStore();
    return redact({
      msg: message,
      request_id: ctx?.request_id ?? getRequestId(),
      task_id: ctx?.task_id,
      conversation_id: ctx?.conversation_id,
      hotel_owner_id: ctx?.hotel_owner_id,
      branch_id: ctx?.branch_id,
      account_id: ctx?.account_id,
      ...fields,
    });
  }
}
