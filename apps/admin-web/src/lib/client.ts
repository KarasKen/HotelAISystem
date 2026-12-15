import { ApiClientError, HotelApiClient } from "@hotel/api-client";
import { HotelRealtimeClient } from "@hotel/realtime-client";
import { loadClientEnv } from "@hotel/config";
import { loadPlatformSession, savePlatformSession, type PlatformSession } from "../session";

const env = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

let token: string | null = localStorage.getItem("hotel_access_token");
let refreshInFlight: Promise<string | null> | null = null;
let onAuthLost: (() => void) | null = null;

export function setAccessToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem("hotel_access_token", t);
  else localStorage.removeItem("hotel_access_token");
}

export function setAuthLostHandler(handler: (() => void) | null) {
  onAuthLost = handler;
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
      return access;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

class PlatformApiClient extends HotelApiClient {
  override async request<T>(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      query?: Record<string, string | number | undefined | null>;
      auth?: "staff" | "guest" | "none";
      headers?: Record<string, string>;
    } = {},
  ): Promise<T> {
    try {
      return await super.request<T>(method, path, opts);
    } catch (err) {
      const authMode = opts.auth ?? "staff";
      if (!(err instanceof ApiClientError) || err.status !== 401 || authMode === "none") {
        throw err;
      }
      const next = await refreshAccessToken();
      if (!next) {
        onAuthLost?.();
        throw err;
      }
      return super.request<T>(method, path, opts);
    }
  }
}

export const api = new PlatformApiClient({
  baseUrl: env.API_BASE_URL,
  staffTokenProvider: () => token,
});

export const realtime = new HotelRealtimeClient({
  url: env.API_BASE_URL,
  tokenProvider: async () => token,
});
