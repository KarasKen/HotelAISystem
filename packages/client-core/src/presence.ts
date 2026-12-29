import { useEffect } from "react";
import { useApi } from "./client";
import type { Session } from "./session";

const PRESENCE_HEARTBEAT_MS = 20_000;

/** 登录期间定期上报在线心跳。退出或关掉页面后，超过窗口即显示不在线。 */
export function useAccountPresence(session: Session | null) {
  const api = useApi();

  useEffect(() => {
    if (!session?.accessToken) return;
    let cancelled = false;
    const beat = () => {
      if (cancelled) return;
      void api("/v1/auth/presence", { method: "POST" }).catch(() => undefined);
    };
    beat();
    const timer = setInterval(beat, PRESENCE_HEARTBEAT_MS);
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") beat();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      cancelled = true;
      clearInterval(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [api, session?.accessToken, session?.accountId]);
}
