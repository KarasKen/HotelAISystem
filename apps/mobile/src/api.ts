const API_BASE = (process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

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
      const res = await fetch(`${API_BASE}/v1/auth/refresh`, {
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
  const url = `${API_BASE}${path}${query ? `?${query}` : ""}`;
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
