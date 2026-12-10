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

export function mapHttpError(status: number, body: unknown): ApiClientError {
  const rec = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const code = String(rec.code ?? rec.reason_code ?? `http_${status}`);
  const message = String(rec.message ?? rec.error ?? `HTTP ${status}`);
  if (status === 401) return new ApiClientError(401, code || "unauthenticated", message, body);
  if (status === 403) return new ApiClientError(403, code || "forbidden", message, body);
  if (status === 409) return new ApiClientError(409, code || "conflict", message, body);
  if (status === 422) return new ApiClientError(422, code || "validation_error", message, body);
  return new ApiClientError(status, code, message, body);
}
