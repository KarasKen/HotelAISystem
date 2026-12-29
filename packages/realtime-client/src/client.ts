import { io, type Socket } from "socket.io-client";

export type TokenProvider = () => string | null | Promise<string | null>;

export interface RealtimeClientOptions {
  url: string;
  tokenProvider: TokenProvider;
  path?: string;
}

export type RealtimeHandler = (event: { event_id: string; type: string; payload: unknown; version?: number }) => void;

/** Shared Socket.IO client with event_id dedupe, reconnect, and snapshot sync hooks. */
export class HotelRealtimeClient {
  private socket: Socket | null = null;
  private readonly seen = new Set<string>();
  private readonly handlers = new Map<string, Set<RealtimeHandler>>();
  private lastVersions = new Map<string, number>();

  constructor(private readonly opts: RealtimeClientOptions) {}

  async connect() {
    if (this.socket) return;
    const token = await this.opts.tokenProvider();
    this.socket = io(this.opts.url, {
      path: this.opts.path ?? "/socket.io",
      auth: { token },
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
    });

    this.socket.on("connect", () => {
      this.emitLocal("connection", { event_id: `conn_${Date.now()}`, type: "realtime.connected", payload: {} });
    });
    this.socket.on("disconnect", () => {
      this.emitLocal("connection", { event_id: `disc_${Date.now()}`, type: "realtime.disconnected", payload: {} });
    });
    this.socket.on("event", (raw: unknown) => this.handleIncoming(raw));
    this.socket.on("sync", (raw: unknown) => this.handleIncoming(raw));
  }

  async subscribe(topics: string[]) {
    await this.connect();
    this.socket?.emit("subscribe", { topics });
  }

  async requestSync(scope: { branch_id?: string; since_event_id?: string }) {
    await this.connect();
    this.socket?.emit("sync", scope);
  }

  on(type: string, handler: RealtimeHandler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(handler);
    return () => this.handlers.get(type)?.delete(handler);
  }

  disconnect() {
    this.socket?.disconnect();
    this.socket = null;
  }

  private handleIncoming(raw: unknown) {
    const ev = raw as { event_id?: string; type?: string; payload?: unknown; version?: number; entity_id?: string };
    if (!ev?.event_id || !ev.type) return;
    if (this.seen.has(ev.event_id)) return;
    this.seen.add(ev.event_id);
    if (this.seen.size > 5000) {
      const first = this.seen.values().next().value;
      if (first) this.seen.delete(first);
    }
    if (typeof ev.version === "number" && ev.entity_id) {
      const prev = this.lastVersions.get(ev.entity_id) ?? 0;
      if (ev.version < prev) return; // ignore stale / out-of-order version rollback
      this.lastVersions.set(ev.entity_id, ev.version);
    }
    const normalized = {
      event_id: ev.event_id,
      type: ev.type,
      payload: ev.payload,
      ...(typeof ev.version === "number" ? { version: ev.version } : {}),
    };
    this.emitLocal(ev.type, normalized);
    this.emitLocal("*", normalized);
  }

  private emitLocal(type: string, event: { event_id: string; type: string; payload: unknown; version?: number }) {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const h of set) h(event);
  }
}
