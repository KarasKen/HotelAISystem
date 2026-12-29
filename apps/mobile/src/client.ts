import {
  configureNativeVoice,
  configureVoiceEnv,
  copyTextInBrowser,
  createBrowserPrefsStorage,
  createBrowserSessionStorage,
  createHotelClient,
  createSessionStore,
  quickScopedKey,
  readQuickParam,
} from "@hotel/client-core";
import { fetch as expoFetch } from "expo/fetch";
import { Platform } from "react-native";
import { createFileStorage, createSecureStorage } from "./nativeStorage";
import { createNativeVoice } from "./nativeVoice";
import { createUpdateInstaller } from "./nativeUpdate";
import { mobileUi } from "./platformUi";
import appConfig from "../app.json";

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
 * 移动端的「平台接线」：只放 Expo / RN 的差异（存储、录音播放、流式请求、弹窗、代理），
 * 业务逻辑全部在 @hotel/client-core。
 * 原生端没有 localStorage、MediaRecorder，自带 fetch 也读不了流式应答，都要在这里换成系统能力。
 */
const isNative = Platform.OS !== "web";
const prefs = isNative ? createFileStorage("prefs") : createBrowserPrefsStorage();
const sessions = createSessionStore({
  storage: isNative ? createSecureStorage() : createBrowserSessionStorage(),
  key: quickScopedKey("hotel_mobile_session"),
});
if (readQuickParam("quick_account")) sessions.set(null);

const nativeFetch = expoFetch as unknown as typeof fetch;

// Metro 代理不转发 ws upgrade：语音 Socket.IO 一律直连 API
configureVoiceEnv({
  socketOrigin: apiOrigin,
  httpBase: () => resolveApiBase() || apiOrigin(),
  ...(isNative ? { streamFetch: nativeFetch } : {}),
});
configureNativeVoice(createNativeVoice());
const installUpdate = createUpdateInstaller();

export const hotelClient = createHotelClient({
  baseUrl: resolveApiBase,
  voiceSocketOrigin: apiOrigin,
  sessions,
  ...(isNative
    ? {
        appPlatform: "mobile" as const,
        offlineStorage: createFileStorage("offline"),
        streamFetchImpl: nativeFetch,
      }
    : {}),
  platform: {
    ui: mobileUi,
    storage: prefs,
    credentialStorage: isNative ? createSecureStorage() : createBrowserPrefsStorage(),
    copyText: copyTextInBrowser,
    appVersion: appConfig.expo.version,
    ...(installUpdate ? { installUpdate } : {}),
  },
});