export type Session = {
  accessToken: string;
  refreshToken?: string;
  role: string;
  displayName: string;
  accountId: string;
  hotelId: string | null;
  branchId: string | null;
  hotelOwnerId: string | null;
  kind: "account" | "guest";
  stayId?: string;
  roomId?: string;
};

const KEY = "hotel_portal_session";

/**
 * quick-board 多个同源 iframe 会共享同一份 sessionStorage。
 * 必须按 quick_account 分 key，否则后登录的账号会冲掉前面的 AI token，
 * 导致 /v1/ai/me 读成非 AI → 全员灰显「模型未接通」。
 */
function storageKey(): string {
  try {
    if (typeof window === "undefined") return KEY;
    const quick = new URLSearchParams(window.location.search).get("quick_account");
    if (quick) return `${KEY}:${quick}`;
  } catch {
    /* ignore */
  }
  return KEY;
}

/** iframe / 快速登录走 sessionStorage；普通页走 localStorage */
function sessionStore(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    const quick = new URLSearchParams(window.location.search).get("quick_account");
    if (quick || window.self !== window.top) {
      return typeof sessionStorage === "undefined" ? null : sessionStorage;
    }
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSession(): Session | null {
  try {
    const store = sessionStore();
    if (!store) return null;
    const raw = store.getItem(storageKey());
    if (!raw) return null;
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null) {
  try {
    const store = sessionStore();
    if (!store) return;
    const key = storageKey();
    if (!session) store.removeItem(key);
    else store.setItem(key, JSON.stringify(session));
  } catch {
    // Session still works for this window when storage is unavailable.
  }
}
