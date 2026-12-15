import { resolveApiBase } from "./apiBase";

function apiBase() {
  return resolveApiBase();
}

type MobileAuth = {
  accessToken: string;
  refreshToken?: string;
};

let mobileAuth: MobileAuth | null = null;
let refreshInFlight: Promise<string | null> | null = null;
const listeners = new Set<(next: MobileAuth | null) => void>();

export function rememberMobileAuth(next: MobileAuth | null) {
  mobileAuth = next;
}

export function subscribeMobileAuth(listener: (next: MobileAuth | null) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(next: MobileAuth | null) {
  mobileAuth = next;
  for (const listener of listeners) listener(next);
}

function translate(raw: string): string {
  if (raw === "Invalid credentials") return "账号或密码不正确";
  if (raw === "Invalid access token" || raw === "Invalid refresh token") return "登录已过期，请重新登录";
  return raw;
}

async function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      if (!mobileAuth?.refreshToken) return null;
      const res = await fetch(`${apiBase()}/v1/auth/refresh`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: mobileAuth.refreshToken }),
      });
      if (!res.ok) {
        notify(null);
        return null;
      }
      const data = (await res.json()) as { tokens: { access_token: string; refresh_token: string } };
      const next = {
        accessToken: data.tokens.access_token,
        refreshToken: data.tokens.refresh_token,
      };
      notify(next);
      return next.accessToken;
    })().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function request(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    token?: string | null;
    signal?: AbortSignal;
  },
  url: string,
  token: string | null | undefined,
  retried: boolean,
): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method: opts.method ?? "GET",
    headers,
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  if (res.status === 401 && opts.token && !retried && path !== "/v1/auth/refresh") {
    const next = await refreshAccessToken();
    if (next) return request(path, opts, url, next, true);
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
  const params = new URLSearchParams();
  if (opts.query) {
    for (const [key, value] of Object.entries(opts.query)) {
      if (value) params.append(key, value);
    }
  }
  const query = params.toString();
  const url = `${apiBase()}${path}${query ? `?${query}` : ""}`;
  const token = opts.token ? (mobileAuth?.accessToken ?? opts.token) : opts.token;
  const res = await request(path, opts, url, token, false);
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
    const rec =
      data && typeof data === "object"
        ? (data as { error?: { message?: string }; message?: string })
        : {};
    throw new Error(translate(rec.error?.message ?? rec.message ?? `请求失败（${res.status}）`));
  }
  return data as T;
}

/** 消费 /v1/ai/turns/stream：delta 首包 + done 完整结果 */
export async function apiTurnStream(
  opts: {
    token: string;
    body: unknown;
    onDelta: (replyText: string) => void;
    signal?: AbortSignal;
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
  const params = "";
  const url = `${apiBase()}/v1/ai/turns/stream${params}`;
  const token = mobileAuth?.accessToken ?? opts.token;
  const res = await request(
    "/v1/ai/turns/stream",
    {
      method: "POST",
      body: opts.body,
      token,
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
    url,
    token,
    false,
  );
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new Error(translate(text || `请求失败（${res.status}）`));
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

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  opts.signal?.addEventListener("abort", onAbort);

  try {
  while (true) {
    if (opts.signal?.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new DOMException("Aborted", "AbortError");
    }
    const { value, done } = await reader.read();
    if (done) break;
    carry += decoder.decode(value, { stream: true });
    const parts = carry.split("\n\n");
    carry = parts.pop() ?? "";
    for (const part of parts) {
      const lines = part.split(/\n/);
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

  if (streamError) throw new Error(translate(streamError));
  if (!donePayload) throw new Error("流式响应未完成");
  return donePayload;
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
