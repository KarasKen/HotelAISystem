import { loadSession, saveSession, type Session } from "./session";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

let refreshInFlight: Promise<string | null> | null = null;

export function translate(raw: string): string {
  if (raw === "Invalid credentials") return "账号或密码不正确";
  if (raw === "Invalid login request") return "登录信息不完整";
  if (raw === "Invalid access token") return "登录已过期，请重新登录";
  if (raw === "Invalid refresh token") return "登录已过期，请重新登录";
  if (raw === "One-time code already used or invalid") return "入住码无效或已经使用";
  if (raw === "One-time code already used") return "入住码已经使用";
  if (raw === "One-time code expired") return "入住码已过期";
  if (raw === "Published service not found") return "本酒店尚未发布该服务，请先配置服务目录";
  return raw;
}

async function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      const session = loadSession();
      if (!session?.refreshToken) return null;
      const res = await fetch(new URL("/v1/auth/refresh", window.location.origin), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      });
      if (!res.ok) {
        saveSession(null);
        window.dispatchEvent(new Event("hotel-session-cleared"));
        return null;
      }
      const data = (await res.json()) as {
        tokens: { access_token: string; refresh_token: string };
        account?: { display_name?: string };
      };
      const next: Session = {
        ...session,
        accessToken: data.tokens.access_token,
        refreshToken: data.tokens.refresh_token,
        displayName: data.account?.display_name ?? session.displayName,
      };
      saveSession(next);
      window.dispatchEvent(new CustomEvent("hotel-session-refreshed", { detail: next }));
      return next.accessToken;
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function request(path: string, opts: {
  method?: string;
  body?: unknown;
  token?: string | null;
  query?: Record<string, string | undefined | null>;
}, token: string | null | undefined, retried: boolean): Promise<Response> {
  const url = new URL(path, window.location.origin);
  if (opts.query) {
    for (const [key, value] of Object.entries(opts.query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const init: RequestInit = {
    method: opts.method ?? "GET",
    headers,
  };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const res = await fetch(url, init);
  if (res.status === 401 && opts.token && !retried && path !== "/v1/auth/refresh") {
    const next = await refreshAccessToken();
    if (next) return request(path, opts, next, true);
  }
  return res;
}

export async function api<T>(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    token?: string | null;
    query?: Record<string, string | undefined | null>;
  } = {},
): Promise<T> {
  const token = opts.token ? (loadSession()?.accessToken ?? opts.token) : opts.token;
  const res = await request(path, opts, token, false);
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!res.ok) {
    const rec = data && typeof data === "object" ? (data as { error?: { message?: string }; message?: string }) : {};
    const raw = rec.error?.message ?? rec.message ?? `请求失败（${res.status}）`;
    throw new ApiError(res.status, translate(raw));
  }
  return data as T;
}

/** 消费 /v1/ai/turns/stream：delta 首包 + done 完整结果 */
export async function apiTurnStream(
  opts: {
    token: string;
    body: unknown;
    onDelta: (replyText: string) => void;
  },
): Promise<{
  intent?: { reply_text?: string };
  knowledge?: { reply_text?: string };
  safety?: { reply_text?: string };
  reply_text?: string;
  timing?: {
    total_ms?: number;
    intent_source?: string;
    intent_ms?: number;
    first_reply_ms?: number;
  };
}> {
  const token = loadSession()?.accessToken ?? opts.token;
  const res = await request(
    "/v1/ai/turns/stream",
    { method: "POST", body: opts.body, token },
    token,
    false,
  );
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new ApiError(res.status, translate(text || `请求失败（${res.status}）`));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let carry = "";
  let donePayload: {
    intent?: { reply_text?: string };
    knowledge?: { reply_text?: string };
    safety?: { reply_text?: string };
    reply_text?: string;
    timing?: {
      total_ms?: number;
      intent_source?: string;
      intent_ms?: number;
      first_reply_ms?: number;
    };
  } | null = null;
  let streamError: string | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const parts = carry.split("\n\n");
    carry = parts.pop() ?? "";
    for (const part of parts) {
      const lines = part.split(/\r?\n/);
      let event = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      let data: unknown = null;
      try {
        data = JSON.parse(dataLines.join("\n"));
      } catch {
        continue;
      }
      if (event === "delta") {
        const reply = (data as { reply_text?: string }).reply_text;
        if (reply) opts.onDelta(reply);
      } else if (event === "done") {
        donePayload = data as typeof donePayload;
      } else if (event === "error") {
        streamError = (data as { message?: string }).message ?? "turn failed";
      }
    }
  }

  if (streamError) throw new ApiError(500, translate(streamError));
  if (!donePayload) throw new ApiError(502, "流式响应未完成");
  return donePayload;
}
