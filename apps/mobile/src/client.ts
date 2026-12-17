import {
  configureVoiceEnv,
  copyTextInBrowser,
  createBrowserPrefsStorage,
  createBrowserSessionStorage,
  createHotelClient,
  createSessionStore,
  quickScopedKey,
  readQuickParam,
} from "@hotel/client-core";
import { mobileUi } from "./platformUi";

/**
 * Expo Web（8081）走当前页同源，由 metro.config.js 代理到 API，
 * 否则 Chromium 跨域 duplex 流式请求体会直接 Failed to fetch。
 * 原生 App 仍直连 EXPO_PUBLIC_API_BASE_URL。
 */
function apiOrigin(): string {
  return (process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

function resolveApiBase(): string {
  if (typeof window !== "undefined") {
    try {
      const { protocol, hostname, port } = window.location;
      const isLocalWeb =
        protocol.startsWith("http") && (hostname === "localhost" || hostname === "127.0.0.1");
      if (isLocalWeb && port === "8081") return "";
    } catch {
      /* ignore */
    }
  }
  return apiOrigin();
}

/**
 * 移动端的「平台接线」：只放 Expo / RN 的差异（存储、弹窗、代理），
 * 业务逻辑全部在 @hotel/client-core。
 * 原生端没有 localStorage：登录态与偏好用内存（与此前行为一致）。
 */
const sessions = createSessionStore({
  storage: createBrowserSessionStorage(),
  key: quickScopedKey("hotel_mobile_session"),
});
if (readQuickParam("quick_account")) sessions.set(null);

// Metro 代理不转发 ws upgrade：语音 Socket.IO 一律直连 API
configureVoiceEnv({
  socketOrigin: apiOrigin,
  httpBase: () => resolveApiBase() || apiOrigin(),
});

export const hotelClient = createHotelClient({
  baseUrl: resolveApiBase,
  voiceSocketOrigin: apiOrigin,
  sessions,
  platform: {
    ui: mobileUi,
    storage: createBrowserPrefsStorage(),
    copyText: copyTextInBrowser,
  },
});
