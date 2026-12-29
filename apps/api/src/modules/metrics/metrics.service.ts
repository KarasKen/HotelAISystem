import { Injectable } from "@nestjs/common";

type CounterMap = Map<string, number>;

@Injectable()
export class MetricsService {
  private readonly counters: CounterMap = new Map();

  incr(name: string, labels: Record<string, string> = {}, by = 1) {
    const key = `${name}|${Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(",")}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + by);
  }

  snapshot() {
    return [...this.counters.entries()].map(([key, value]) => {
      const sep = key.indexOf("|");
      const name = sep >= 0 ? key.slice(0, sep) : key;
      const labelStr = sep >= 0 ? key.slice(sep + 1) : "";
      const labels: Record<string, string> = {};
      if (labelStr) {
        for (const part of labelStr.split(",").filter(Boolean)) {
          const eq = part.indexOf("=");
          if (eq < 0) continue;
          labels[part.slice(0, eq)] = part.slice(eq + 1);
        }
      }
      return { name, labels, value };
    });
  }

  // Domain helpers — metrics from real events, not page actions
  taskCreated(opts: { duplicate?: boolean } = {}) {
    this.incr(opts.duplicate ? "task.create.duplicate" : "task.create.success");
  }
  taskAction(action: string) {
    this.incr("task.action", { action });
  }
  slaTimeout() {
    this.incr("task.sla.timeout");
  }
  notificationRetry() {
    this.incr("notification.retry");
  }
  deviceOnline(online: boolean) {
    this.incr("device.online", { state: online ? "online" : "offline" });
  }
  accessDenied(kind: string) {
    this.incr("access.denied", { kind });
  }
  chatMessage() {
    this.incr("chat.message.created");
  }
  unreadUpdated() {
    this.incr("chat.unread.updated");
  }
}
