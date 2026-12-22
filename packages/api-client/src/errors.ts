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

/** 词条标记：原样返回简体中文原文，显示前由 client-core 的 errorMessage 按当前语言翻译 */
const tk = (source: string) => source;

/** 服务端没给可读原因时的统一文案；client-core 会补上状态码再翻译 */
export const GENERIC_REQUEST_FAILED = tk("请求失败");

/** 服务端英文错误 → 面向用户的文案（简体中文原文作词条）；所有前端共用，不再各端各一份。 */
export function translateApiMessage(raw: string): string {
  if (/45000081/.test(raw)) {
    return tk(
      "语音识别等包超时：开麦后没有持续收到麦克风数据（常见于虚拟麦无声）。请改用系统默认实体麦后重试",
    );
  }
  switch (raw) {
    case "Invalid credentials":
      return tk("账号或密码不正确");
    case "Invalid login request":
      return tk("登录信息不完整");
    case "Invalid access token":
    case "Invalid refresh token":
      return tk("登录已过期，请重新登录");
    case "One-time code already used or invalid":
      return tk("入住码无效或已经使用");
    case "One-time code already used":
      return tk("入住码已经使用");
    case "One-time code expired":
      return tk("入住码已过期");
    case "Published service not found":
      return tk("本酒店尚未发布该服务，请先配置服务目录");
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
  const message =
    typeof raw === "string" && raw.trim() ? translateApiMessage(raw) : GENERIC_REQUEST_FAILED;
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
