import { mapHttpError, ApiClientError } from "./errors.js";

export type TokenProvider = () => string | null | Promise<string | null>;

export interface HotelApiClientOptions {
  baseUrl: string;
  /** Staff / admin / owner token */
  staffTokenProvider?: TokenProvider;
  /** Restricted guest binding token */
  guestTokenProvider?: TokenProvider;
  fetchImpl?: typeof fetch;
}

export class HotelApiClient {
  private readonly baseUrl: string;
  private readonly staffTokenProvider: TokenProvider | undefined;
  private readonly guestTokenProvider: TokenProvider | undefined;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: HotelApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.staffTokenProvider = opts.staffTokenProvider;
    this.guestTokenProvider = opts.guestTokenProvider;
    this.fetchImpl = opts.fetchImpl ?? fetch.bind(globalThis);
  }

  async request<T>(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      query?: Record<string, string | number | undefined | null>;
      auth?: "staff" | "guest" | "none";
      headers?: Record<string, string>;
    } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
      }
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(opts.headers ?? {}),
    };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";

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

    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), init);
    } catch (err) {
      throw new ApiClientError(0, "network_error", err instanceof Error ? err.message : "network error");
    }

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

  login(body: { purpose?: string; login_name: string; password: string; hotel_id?: string }) {
    return this.request("POST", "/v1/auth/login", { body, auth: "none" });
  }

  register(body: {
    login_name: string;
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
