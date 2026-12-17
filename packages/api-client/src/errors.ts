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

/** 服务端英文错误 → 面向用户的中文；所有前端共用，不再各端各一份。 */
export function translateApiMessage(raw: string): string {
  if (/45000081/.test(raw)) {
    return "语音识别等包超时：开麦后没有持续收到麦克风数据（常见于虚拟麦无声）。请改用系统默认实体麦后重试";
  }
  switch (raw) {
    case "Invalid credentials":
      return "账号或密码不正确";
    case "Invalid login request":
      return "登录信息不完整";
    case "Invalid access token":
    case "Invalid refresh token":
      return "登录已过期，请重新登录";
    case "One-time code already used or invalid":
      return "入住码无效或已经使用";
    case "One-time code already used":
      return "入住码已经使用";
    case "One-time code expired":
      return "入住码已过期";
    case "Published service not found":
      return "本酒店尚未发布该服务，请先配置服务目录";
    default:
      return raw;
  }
}

function readErrorMessage(body: unknown, status: number): { code: string; message: string } {
  const rec = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const nested =
    rec.error && typeof rec.error === "object" ? (rec.error as Record<string, unknown>) : null;
  const code = String(nested?.code ?? rec.code ?? rec.reason_code ?? `http_${status}`);
  const raw = nested?.message ?? rec.message ?? (typeof rec.error === "string" ? rec.error : null);
  const message = typeof raw === "string" && raw.trim() ? translateApiMessage(raw) : `请求失败（${status}）`;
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

