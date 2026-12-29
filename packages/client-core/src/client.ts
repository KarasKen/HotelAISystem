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
  isUnreachableError,
  type ApiQuery,
} from "@hotel/api-client";
import { createConnectionMonitor, type ConnectionMonitor } from "./connection";
import {
  adoptLocale,
  bindLocaleAccount,
  bindLocaleStorage,
  getLocale,
  isLocaleCode,
  setLocalePersistHandler,
  t,
} from "./i18n";
import { createOfflineCache } from "./offlineCache";
import { readQuickParam, type KeyValueStorage, type PlatformAdapter } from "./platform";
import type { Session, SessionStore } from "./session";

export type ApiCallOptions = {
  method?: string;
  body?: unknown;
  query?: ApiQuery;
  signal?: AbortSignal;
  /** none = 匿名接口（登录/注册/入住码） */
  auth?: "staff" | "none";
};

/** 读取类请求等应答的上限；本机有缓存可顶上时不必等那么久 */
const READ_TIMEOUT_MS = 15_000;
const READ_TIMEOUT_WITH_CACHE_MS = 6_000;

export type AppPlatform = "web" | "mobile" | "desktop";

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
  connection: ConnectionMonitor;
  /** 版本检查用 */
  appPlatform: AppPlatform;
}

export type CreateHotelClientOptions = {
  baseUrl: () => string;
  voiceSocketOrigin?: () => string;
  sessions: SessionStore;
  platform: PlatformAdapter;
  fetchImpl?: typeof fetch;
  /** 能读流式响应体的 fetch；原生端必须提供 */
  streamFetchImpl?: typeof fetch;
  /** 安装版 App 传入：断网时用上次读到的内容撑住页面。网页版不传 */
  offlineStorage?: KeyValueStorage;
  appPlatform?: AppPlatform;
};

export function createHotelClient(opts: CreateHotelClientOptions): HotelClient {
  const { sessions } = opts;
  bindLocaleStorage(opts.platform.storage);
  let refreshInFlight: Promise<string | null> | null = null;
  const connection = createConnectionMonitor({
    baseUrl: opts.baseUrl,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });
  const offline = opts.offlineStorage ? createOfflineCache(opts.offlineStorage) : null;

  // 刷新专用裸客户端：auth=none，避免 401 递归
  const bare = new HotelApiClient({
    baseUrl: opts.baseUrl,
    localeProvider: () => getLocale(),
    onReachability: connection.report,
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
          // 凭证被服务端明确拒绝才清登录态；断网、限流、网关报错都保留会话
          if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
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
    onReachability: connection.report,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.streamFetchImpl ? { streamFetchImpl: opts.streamFetchImpl } : {}),
  });

  const api: ApiFn = async <T>(path: string, callOpts: ApiCallOptions = {}): Promise<T> => {
    const method = callOpts.method ?? "GET";
    const req = {
      method,
      path,
      ...(callOpts.query ? { query: callOpts.query } : {}),
      ...(callOpts.body !== undefined ? { body: callOpts.body } : {}),
    };
    const accountId = sessions.get()?.accountId ?? null;
    const cache = offline && accountId && offline.accepts(req) ? offline : null;
    const cached = cache && accountId ? cache.read<T>(accountId, req) : null;

    if (!connection.online()) {
      // 已知断线：有缓存直接用。操作类请求先探一次，恢复了照常发，没恢复马上报错，不让人干等
      if (cached) return cached.value;
      if (method !== "GET" && !(await connection.probe())) {
        throw new ApiClientError(0, "network_error", "offline");
      }
    }

    try {
      const value = await http.request<T>(method, path, {
        ...(callOpts.body !== undefined ? { body: callOpts.body } : {}),
        ...(callOpts.query ? { query: callOpts.query } : {}),
        ...(callOpts.signal ? { signal: callOpts.signal } : {}),
        ...(method === "GET" ? { timeoutMs: cached ? READ_TIMEOUT_WITH_CACHE_MS : READ_TIMEOUT_MS } : {}),
        auth: callOpts.auth ?? "staff",
      });
      // 请求途中可能已退出或换号，别把旧账号的内容写回来
      if (cache && accountId && sessions.get()?.accountId === accountId) cache.write(accountId, req, value);
      return value;
    } catch (err) {
      if (cached && isUnreachableError(err)) return cached.value;
      throw err;
    }
  };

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

  // 退出登录或换账号：本机缓存的聊天、任务一并清掉
  let cachedFor = sessions.get()?.accountId ?? null;
  if (!cachedFor) offline?.clear();
  sessions.subscribe((session) => {
    const next = session?.accountId ?? null;
    if (next === cachedFor) return;
    cachedFor = next;
    offline?.clear();
  });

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
    connection,
    appPlatform: opts.appPlatform ?? "web",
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

/** 断线提示条的文案；连得上服务器时为 null */
export function useConnectionNotice(): string | null {
  const { connection } = useHotelClient();
  const online = useSyncExternalStore(connection.subscribe, connection.online, connection.online);
  return online ? null : t("无法连接到服务器，正在自动重连…");
}

/** 取出错误的可展示文案；已登记词条的错误（含 api-client 的翻译）按当前语言显示 */
export function errorMessage(err: unknown, fallback: string): string {
  if (isUnreachableError(err)) return t("无法连接到服务器，请检查网络后重试");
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
