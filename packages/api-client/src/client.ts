import { mapHttpError, ApiClientError } from "./errors.js";

export type TokenProvider = () => string | null | Promise<string | null>;

export interface HotelApiClientOptions {
  /**
   * API 根地址。空串 = 同源相对路径（Vite / Expo Web 代理场景）。
   * 可传函数，便于运行时按环境决定。
   */
  baseUrl: string | (() => string);
  /** Staff / admin / owner token */
  staffTokenProvider?: TokenProvider;
  /** Restricted guest binding token */
  guestTokenProvider?: TokenProvider;
  /**
   * 401 时尝试刷新登录态；返回新 access token 则自动重放一次，返回 null 则抛原 401。
   * 全仓库所有前端共用这一条刷新通道，不再各写一份。
   */
  refreshAccessToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  /** 流式响应专用。React Native 自带的 fetch 没有 res.body，原生端要传能读流的实现 */
  streamFetchImpl?: typeof fetch;
  /** 每次请求后告知服务器是否连得上（true=有应答；false=断网、超时或网关 502/503/504） */
  onReachability?: (reachable: boolean) => void;
  /** 当前界面语言代码；服务端据此把任务摘要、聊天正文等业务内容翻成该语言 */
  localeProvider?: () => string | null;
}

export type ApiQuery = Record<string, string | number | undefined | null>;

export interface ApiRequestOptions {
  body?: unknown;
  query?: ApiQuery;
  auth?: "staff" | "guest" | "none";
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** 等服务器应答的上限；超时按连不上服务器处理。不传则不限 */
  timeoutMs?: number;
}

/** 连不上服务器：没有应答，或代理/网关替它回了 502/503/504 */
export function isUnreachableError(err: unknown): boolean {
  return err instanceof ApiClientError && isUnreachableStatus(err.status);
}

function isUnreachableStatus(status: number): boolean {
  return status === 0 || status === 502 || status === 503 || status === 504;
}

/** 部分运行时（Hermes）没有 DOMException，统一造一个 name 为 AbortError 的错误 */
function abortError(): Error {
  const err = new Error("Aborted");
  err.name = "AbortError";
  return err;
}

/** 服务端 SSE 事件（event: xxx / data: json） */
export interface SseEvent {
  event: string;
  data: unknown;
}

export class HotelApiClient {
  private readonly baseUrlOpt: string | (() => string);
  private readonly staffTokenProvider: TokenProvider | undefined;
  private readonly guestTokenProvider: TokenProvider | undefined;
  private readonly refreshAccessToken: (() => Promise<string | null>) | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly streamFetchImpl: typeof fetch;
  private readonly onReachability: ((reachable: boolean) => void) | undefined;
  private readonly localeProvider: (() => string | null) | undefined;

  constructor(opts: HotelApiClientOptions) {
    this.baseUrlOpt = opts.baseUrl;
    this.staffTokenProvider = opts.staffTokenProvider;
    this.guestTokenProvider = opts.guestTokenProvider;
    this.refreshAccessToken = opts.refreshAccessToken;
    this.fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
    this.streamFetchImpl = opts.streamFetchImpl ?? this.fetchImpl;
    this.onReachability = opts.onReachability;
    this.localeProvider = opts.localeProvider;
  }

  /** 当前生效的 API 根（无尾斜杠；同源为空串） */
  get baseUrl(): string {
    const raw = typeof this.baseUrlOpt === "function" ? this.baseUrlOpt() : this.baseUrlOpt;
    return raw.replace(/\/$/, "");
  }

  private buildUrl(path: string, query?: ApiQuery): string {
    let url = `${this.baseUrl}${path}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
      }
      const qs = params.toString();
      if (qs) url += `${url.includes("?") ? "&" : "?"}${qs}`;
    }
    return url;
  }

  private async buildHeaders(opts: ApiRequestOptions): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(opts.headers ?? {}),
    };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const locale = this.localeProvider?.();
    if (locale) headers["X-Hotel-Locale"] = locale;

    const auth = opts.auth ?? "staff";
    if (auth === "staff" && this.staffTokenProvider) {
      const token = await this.staffTokenProvider();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    if (auth === "guest" && this.guestTokenProvider) {
      const token = await this.guestTokenProvider();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
        headers["X-Guest-Token"] = token;
      }
    }
    return headers;
  }

  private async send(
    method: string,
    path: string,
    opts: ApiRequestOptions,
    retried: boolean,
    fetchImpl: typeof fetch = this.fetchImpl,
  ): Promise<Response> {
    const headers = await this.buildHeaders(opts);
    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

    // 调用方的取消和超时合成一个信号；AbortSignal.any 在原生端不可用
    const outer = opts.signal;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let forwardAbort: (() => void) | null = null;
    if (opts.timeoutMs) {
      const linked = new AbortController();
      forwardAbort = () => linked.abort();
      if (outer?.aborted) linked.abort();
      else outer?.addEventListener("abort", forwardAbort);
      timer = setTimeout(() => linked.abort(), opts.timeoutMs);
      init.signal = linked.signal;
    } else if (outer) {
      init.signal = outer;
    }

    let res: Response;
    try {
      res = await fetchImpl(this.buildUrl(path, opts.query), init);
    } catch (err) {
      // 各运行时抛的取消错误名字不同，以信号为准
      if (outer?.aborted) throw abortError();
      this.onReachability?.(false);
      throw new ApiClientError(0, "network_error", err instanceof Error ? err.message : "network error");
    } finally {
      if (timer) clearTimeout(timer);
      // 轮询会反复用同一个 signal，必须摘掉监听。流式请求不设超时，不走这条
      if (forwardAbort) outer?.removeEventListener("abort", forwardAbort);
    }
    this.onReachability?.(!isUnreachableStatus(res.status));

    const auth = opts.auth ?? "staff";
    if (
      res.status === 401 &&
      auth !== "none" &&
      !retried &&
      this.refreshAccessToken &&
      path !== "/v1/auth/refresh"
    ) {
      const next = await this.refreshAccessToken();
      if (next) return this.send(method, path, opts, true, fetchImpl);
    }
    return res;
  }

  async request<T>(method: string, path: string, opts: ApiRequestOptions = {}): Promise<T> {
    const res = await this.send(method, path, opts, false);
    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { message: text };
      }
    }
    if (!res.ok) throw mapHttpError(res.status, body);
    return body as T;
  }

  /**
   * 消费 SSE（POST + text/event-stream）。每个事件回调一次；流结束后 resolve。
   * 对客流式回合（/v1/ai/turns/stream）等走这里，不再各端自己拆 chunk。
   */
  async stream(
    method: string,
    path: string,
    opts: ApiRequestOptions & { onEvent: (event: SseEvent) => void },
  ): Promise<void> {
    const res = await this.send(
      method,
      path,
      { ...opts, headers: { ...opts.headers, Accept: "text/event-stream" } },
      false,
      this.streamFetchImpl,
    );
    if (res.ok && !res.body) {
      throw new ApiClientError(res.status, "stream_unsupported", "Streaming response is not supported here");
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let body: unknown = text ? { message: text } : null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        /* keep raw text */
      }
      throw mapHttpError(res.status, body);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let carry = "";
    const onAbort = () => {
      void reader.cancel().catch(() => undefined);
    };
    opts.signal?.addEventListener("abort", onAbort);
    try {
      for (;;) {
        if (opts.signal?.aborted) {
          await reader.cancel().catch(() => undefined);
          throw abortError();
        }
        const { value, done } = await reader.read();
        if (done) break;
        carry += decoder.decode(value, { stream: true });
        const parts = carry.split("\n\n");
        carry = parts.pop() ?? "";
        for (const part of parts) {
          let event = "message";
          const dataLines: string[] = [];
          for (const line of part.split(/\r?\n/)) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
          }
          if (!dataLines.length) continue;
          let data: unknown;
          try {
            data = JSON.parse(dataLines.join("\n"));
          } catch {
            continue;
          }
          opts.onEvent({ event, data });
        }
      }
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }

  login(body: {
    purpose?: string;
    login_name: string;
    password: string;
    hotel_id?: string;
    client?: "hotel" | "platform";
  }) {
    return this.request("POST", "/v1/auth/login", { body, auth: "none" });
  }

  register(body: {
    email: string;
    phone_e164: string;
    email_code?: string;
    phone_code?: string;
    password: string;
    display_name?: string;
    hotel_display_name?: string;
    role?: string;
  }) {
    return this.request("POST", "/v1/auth/register", { body, auth: "none" });
  }

  listTasks(query: Record<string, string | number | undefined>) {
    return this.request("GET", "/v1/tasks", { query });
  }

  taskAction(id: string, body: Record<string, unknown>) {
    return this.request("POST", `/v1/tasks/${id}/actions`, { body });
  }

  getTask(id: string) {
    return this.request("GET", `/v1/tasks/${id}`);
  }

  listContacts(query: Record<string, string | undefined>) {
    return this.request("GET", "/v1/chat/contacts", { query });
  }

  listConversations(query: Record<string, string | undefined>) {
    return this.request("GET", "/v1/chat/conversations", { query });
  }

  createConversation(body: Record<string, unknown>) {
    return this.request("POST", "/v1/chat/conversations", { body });
  }

  sendMessage(body: Record<string, unknown>) {
    return this.request("POST", "/v1/chat/messages", { body });
  }

  markRead(conversationId: string, body: Record<string, unknown>) {
    return this.request("POST", `/v1/chat/conversations/${conversationId}/read`, { body });
  }

  consumeBinding(body: { code: string; guest_label?: string }) {
    return this.request("POST", "/v1/guest-bindings/consume", { body, auth: "none" });
  }

  financeSummary(hotelId: string) {
    return this.request("GET", "/v1/hotel/finance/summary", { query: { hotel_id: hotelId } });
  }

  deviceHeartbeat(body: Record<string, unknown>) {
    return this.request("POST", "/v1/devices/heartbeat", { body, auth: "none" });
  }
}
