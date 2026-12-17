import {
  configureVoiceEnv,
  copyTextInBrowser,
  createBrowserPrefsStorage,
  createBrowserSessionStorage,
  createBrowserUi,
  createHotelClient,
  createSessionStore,
  quickScopedKey,
  readQuickParam,
} from "@hotel/client-core";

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

// 网页经 Vite 同源代理访问 API 与语音 Socket
const origin = () => window.location.origin;
configureVoiceEnv({ socketOrigin: origin, httpBase: origin });

export const hotelClient = createHotelClient({
  baseUrl: () => "",
  voiceSocketOrigin: origin,
  sessions,
  platform: {
    ui: createBrowserUi(),
    storage: createBrowserPrefsStorage(),
    copyText: copyTextInBrowser,
  },
});
