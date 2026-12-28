/**
 * 服务器连接状态：全端共用一份。
 * 单次请求失败不立刻报断线，先探一次 /health；确认连不上才切到离线，之后定时探测直到恢复。
 */

const PROBE_TIMEOUT_MS = 4_000;
const RETRY_MS = 3_000;

export interface ConnectionMonitor {
  /** 当前是否连得上服务器 */
  online(): boolean;
  subscribe(listener: () => void): () => void;
  /** 由 HTTP 层上报每次请求的结果 */
  report(reachable: boolean): void;
  /** 立刻探一次；多处同时调用只发一个请求 */
  probe(): Promise<boolean>;
}

export function createConnectionMonitor(opts: {
  baseUrl: () => string;
  fetchImpl?: typeof fetch;
}): ConnectionMonitor {
  const doFetch: typeof fetch = opts.fetchImpl ?? ((...args) => fetch(...args));
  const listeners = new Set<() => void>();
  let online = true;
  let probing: Promise<boolean> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  function setOnline(next: boolean) {
    if (next && retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (online === next) return;
    online = next;
    for (const listener of listeners) listener();
  }

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void probe();
    }, RETRY_MS);
  }

  async function ping(): Promise<boolean> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await doFetch(`${opts.baseUrl().replace(/\/$/, "")}/health`, { signal: abort.signal });
      return res.status < 500;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function probe(): Promise<boolean> {
    if (!probing) {
      probing = ping()
        .then((ok) => {
          setOnline(ok);
          if (!ok) scheduleRetry();
          return ok;
        })
        .finally(() => {
          probing = null;
        });
    }
    return probing;
  }

  return {
    online: () => online,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    report: (reachable) => {
      if (reachable) setOnline(true);
      else if (online) void probe();
    },
    probe,
  };
}
