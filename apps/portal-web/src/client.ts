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
import { portalUi } from "./platformUi";

/**
 * 网页端的「平台接线」：这里只放浏览器差异（存储、弹窗、同源代理），
 * 所有业务逻辑都在 @hotel/client-core。
 */
const sessions = createSessionStore({
  storage: createBrowserSessionStorage(),
  key: quickScopedKey("hotel_portal_session"),
});
// quick_account 每次都重新快速登录，不沿用旧会话
if (readQuickParam("quick_account")) sessions.set(null);

// PC 端 App 的页面在安装包里：HTTP 由外壳转发，Socket 直连服务器。
// 网页版经 Vite 同源代理访问 API 与语音 Socket。
const desktop = window.hotelDesktop;
const origin = () => desktop?.serverUrl ?? window.location.origin;
configureVoiceEnv({ socketOrigin: origin, httpBase: () => window.location.origin });

/** 只有 PC 端 App 能改服务器地址 */
export const openServerSettings = desktop ? () => void desktop.openServerSettings() : null;

export const hotelClient = createHotelClient({
  baseUrl: () => "",
  voiceSocketOrigin: origin,
  sessions,
  ...(desktop ? { appPlatform: "desktop" as const, offlineStorage: window.localStorage } : {}),
  platform: {
    ui: portalUi,
    storage: createBrowserPrefsStorage(),
    credentialStorage: createBrowserPrefsStorage(),
    copyText: copyTextInBrowser,
    ...(desktop?.appVersion ? { appVersion: desktop.appVersion } : {}),
    ...(desktop ? { installUpdate: (pkg: { url: string; sha256: string | null }) => desktop.installUpdate(pkg) } : {}),
    ...(desktop?.applyBrandIcon
      ? { applyBrandIcon: (icon: { url: string; version: string }) => desktop.applyBrandIcon(icon) }
      : {}),
  },
});
