import { HotelApiClient } from "@hotel/api-client";
import { HotelRealtimeClient } from "@hotel/realtime-client";
import { loadClientEnv } from "@hotel/config";
import { loadPlatformSession, savePlatformSession, type PlatformSession } from "../session";

const env = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

let token: string | null = localStorage.getItem("hotel_access_token");
let refreshInFlight: Promise<string | null> | null = null;
let onAuthLost: (() => void) | null = null;
let onTokenRefresh: ((accessToken: string) => void) | null = null;

export function setAccessToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem("hotel_access_token", t);
  else localStorage.removeItem("hotel_access_token");
}

export function getAccessToken() {
  return token ?? loadPlatformSession()?.accessToken ?? null;
}

export function getApiBaseUrl() {
  return env.API_BASE_URL.replace(/\/$/, "");
}

export function setAuthLostHandler(handler: (() => void) | null) {
  onAuthLost = handler;
}

export function setTokenRefreshHandler(handler: ((accessToken: string) => void) | null) {
  onTokenRefresh = handler;
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const session = loadPlatformSession();
    const refreshToken = session?.refreshToken;
    if (!refreshToken) return null;
    try {
      const res = await fetch(`${env.API_BASE_URL.replace(/\/$/, "")}/v1/auth/refresh`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      const text = await res.text();
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      if (!res.ok) return null;
      const tokens = body?.tokens as { access_token?: string; refresh_token?: string } | undefined;
      const access = tokens?.access_token;
      if (!access || !session) return null;
      const next: PlatformSession = {
        accessToken: access,
        role: session.role,
        displayName: session.displayName,
        accountId: session.accountId,
      };
      if (tokens?.refresh_token) next.refreshToken = tokens.refresh_token;
      else if (session.refreshToken) next.refreshToken = session.refreshToken;
      savePlatformSession(next);
      setAccessToken(access);
      onTokenRefresh?.(access);
      return access;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export const api = new HotelApiClient({
  baseUrl: env.API_BASE_URL,
  staffTokenProvider: () => token,
  // 401 自动刷新：与全仓库共用 HotelApiClient 内置的刷新通道；刷新失败视为登录失效
  refreshAccessToken: async () => {
    const next = await refreshAccessToken();
    if (!next) onAuthLost?.();
    return next;
  },
});

export const realtime = new HotelRealtimeClient({
  url: env.API_BASE_URL,
  tokenProvider: async () => token,
});

/** 安装包按原始字节上传，不能走 JSON 客户端；过期登录态要先刷新再重试 */
export async function authorizedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const send = (access: string | null) => {
    const headers = new Headers(init.headers);
    if (access) headers.set("Authorization", `Bearer ${access}`);
    return fetch(input, { ...init, headers });
  };
  const res = await send(getAccessToken());
  if (res.status !== 401) return res;
  const next = await refreshAccessToken();
  if (!next) {
    onAuthLost?.();
    return res;
  }
  return send(next);
}
