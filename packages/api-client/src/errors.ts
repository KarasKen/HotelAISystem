export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

function readErrorMessage(body: unknown, status: number): { code: string; message: string } {
  const rec = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const nested =
    rec.error && typeof rec.error === "object" ? (rec.error as Record<string, unknown>) : null;
  const code = String(nested?.code ?? rec.code ?? rec.reason_code ?? `http_${status}`);
  const raw = nested?.message ?? rec.message ?? (typeof rec.error === "string" ? rec.error : null);
  const message = typeof raw === "string" && raw.trim() ? raw : `HTTP ${status}`;
  return { code, message };
}

export function mapHttpError(status: number, body: unknown): ApiClientError {
  const { code, message } = readErrorMessage(body, status);
  if (status === 401) return new ApiClientError(401, code || "unauthenticated", message, body);
  if (status === 403) return new ApiClientError(403, code || "forbidden", message, body);
  if (status === 409) return new ApiClientError(409, code || "conflict", message, body);
  if (status === 422) return new ApiClientError(422, code || "validation_error", message, body);
  return new ApiClientError(status, code, message, body);
}
