import {
  createContext,
  createElement,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ApiClientError,
  GENERIC_REQUEST_FAILED,
  HotelApiClient,
  type ApiQuery,
} from "@hotel/api-client";
import {
  adoptLocale,
  bindLocaleAccount,
  bindLocaleStorage,
  getLocale,
  isLocaleCode,
  setLocalePersistHandler,
  t,
} from "./i18n";
import { readQuickParam, type PlatformAdapter } from "./platform";
import type { Session, SessionStore } from "./session";

export type ApiCallOptions = {
  method?: string;
  body?: unknown;
  query?: ApiQuery;
  signal?: AbortSignal;
  /** none = 匿名接口（登录/注册/入住码） */
  auth?: "staff" | "none";
};

/** 业务代码唯一的 HTTP 入口：路径 + 选项，鉴权/刷新/错误翻译由底层统一处理 */
export type ApiFn = <T>(path: string, opts?: ApiCallOptions) => Promise<T>;

export interface HotelClient {
  api: ApiFn;
  http: HotelApiClient;
  sessions: SessionStore;
  platform: PlatformAdapter;
  /** API 根（同源代理为空串） */
  baseUrl(): string;
  /** 语音 Socket.IO 直连源（各端代理能力不同，由端提供） */
  voiceSocketOrigin(): string;
}

export type CreateHotelClientOptions = {
  baseUrl: () => string;
  voiceSocketOrigin?: () => string;
  sessions: SessionStore;
  platform: PlatformAdapter;
  fetchImpl?: typeof fetch;
};

export function createHotelClient(opts: CreateHotelClientOptions): HotelClient {
  const { sessions } = opts;
  bindLocaleStorage(opts.platform.storage);
  let refreshInFlight: Promise<string | null> | null = null;

  // 刷新专用裸客户端：auth=none，避免 401 递归
  const bare = new HotelApiClient({
    baseUrl: opts.baseUrl,
    localeProvider: () => getLocale(),
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });

  async function refreshAccessToken(): Promise<string | null> {
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        const session = sessions.get();
        if (!session?.refreshToken) return null;
        try {
          const data = await bare.request<{
            tokens: { access_token: string; refresh_token: string };
            account?: { display_name?: string; ui_locale?: string | null };
          }>("POST", "/v1/auth/refresh", {
            body: { refresh_token: session.refreshToken },
            auth: "none",
          });
          sessions.patch({
            accessToken: data.tokens.access_token,
            refreshToken: data.tokens.refresh_token,
            ...(data.account?.display_name ? { displayName: data.account.display_name } : {}),
            ...(data.account && "ui_locale" in data.account
              ? { uiLocale: data.account.ui_locale ?? null }
              : {}),
          });
          return data.tokens.access_token;
        } catch (err) {
          // 凭证被服务端拒绝才清登录态；网络抖动保留会话
          if (err instanceof ApiClientError && err.status >= 400 && err.status < 500) {
            sessions.set(null);
          }
          return null;
        }
      })().finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  const http = new HotelApiClient({
    baseUrl: opts.baseUrl,
    staffTokenProvider: () => sessions.get()?.accessToken ?? null,
    refreshAccessToken,
    localeProvider: () => getLocale(),
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });

  const api: ApiFn = (path, callOpts = {}) =>
    http.request(callOpts.method ?? "GET", path, {
      ...(callOpts.body !== undefined ? { body: callOpts.body } : {}),
      ...(callOpts.query ? { query: callOpts.query } : {}),
      ...(callOpts.signal ? { signal: callOpts.signal } : {}),
      auth: callOpts.auth ?? "staff",
    });

  function persistUiLocale(locale: string) {
    const session = sessions.get();
    if (!session || session.uiLocale === locale) return;
    sessions.patch({ uiLocale: locale });
    void api("/v1/auth/ui-locale", { method: "POST", body: { ui_locale: locale } }).catch(() => {
      /* 界面已经切过去了，下次登录还会再向账号核对 */
    });
  }

  function syncSessionLocale(session: Session | null) {
    bindLocaleAccount(session?.accountId ?? readQuickParam("quick_account"), Boolean(session));
    if (session && isLocaleCode(session.uiLocale)) adoptLocale(session.uiLocale);
    // null = 账号还没选过语言，把当前界面语言记上去；undefined = 旧会话，等 /me 核对
    if (session && session.uiLocale === null) persistUiLocale(getLocale());
  }

  setLocalePersistHandler((locale) => persistUiLocale(locale));
  sessions.subscribe(syncSessionLocale);
  syncSessionLocale(sessions.get());

  if (sessions.get()) {
    void api<{ ui_locale?: string | null }>("/v1/auth/me", { method: "POST" })
      .then((data) => {
        if (!sessions.get()) return;
        sessions.patch({ uiLocale: data.ui_locale ?? null });
      })
      .catch(() => {
        /* 核对失败时继续用本账号缓存的语言 */
      });
  }

  return {
    api,
    http,
    sessions,
    platform: opts.platform,
    baseUrl: () => http.baseUrl,
    voiceSocketOrigin: opts.voiceSocketOrigin ?? (() => http.baseUrl),
  };
}

const ClientContext = createContext<HotelClient | null>(null);

export function HotelClientProvider(props: { client: HotelClient; children?: ReactNode }) {
  return createElement(ClientContext.Provider, { value: props.client }, props.children);
}

export function useHotelClient(): HotelClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error("Missing HotelClientProvider at the app root");
  return client;
}

export function useApi(): ApiFn {
  return useHotelClient().api;
}

export function usePlatform(): PlatformAdapter {
  return useHotelClient().platform;
}

/** 订阅全局登录态；退出/被踢/刷新 token 后自动重渲染 */
export function useSessionState(): Session | null {
  const { sessions } = useHotelClient();
  return useSyncExternalStore(
    (onChange) => sessions.subscribe(onChange),
    () => sessions.get(),
    () => sessions.get(),
  );
}

/** 取出错误的可展示文案；已登记词条的错误（含 api-client 的翻译）按当前语言显示 */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError && err.message === GENERIC_REQUEST_FAILED) {
    return t("请求失败（{status}）", { status: err.status });
  }
  return err instanceof Error && err.message ? t(err.message) : fallback;
}

export function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== "undefined" && err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}
