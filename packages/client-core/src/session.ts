import { t } from "./i18n";
import { createMemoryStorage, type KeyValueStorage } from "./platform";

/** 全端统一的登录态（旅客与账号同一结构） */
export type Session = {
  accessToken: string;
  refreshToken?: string;
  role: string;
  displayName: string;
  accountId: string;
  hotelId: string | null;
  branchId: string | null;
  hotelOwnerId: string | null;
  /** 副总管辖分店；登录/刷新时带上，服务端鉴权仍会热加载 */
  managedBranchIds: string[];
  kind: "account" | "guest";
  stayId?: string;
  roomId?: string;
  /** 账号记下的界面语言；尚未选过时为空 */
  uiLocale?: string | null;
};

export type LoginResponse = {
  tokens: { access_token: string; refresh_token: string };
  principal: {
    account_id: string;
    hotel_owner_id: string | null;
    hotel_id: string | null;
    branch_id: string | null;
    role: string;
    managed_branch_ids?: string[];
  };
  account: { id: string; display_name: string; role: string; ui_locale?: string | null };
};

export type GuestBindResponse = {
  access_token: string;
  refresh_token: string;
  guest_account_id: string;
  hotel_id: string;
  branch_id: string;
  stay_id: string;
  room_id: string;
  ui_locale?: string | null;
};

export function sessionFromLogin(res: LoginResponse): Session {
  return {
    accessToken: res.tokens.access_token,
    refreshToken: res.tokens.refresh_token,
    role: res.account.role,
    displayName: res.account.display_name,
    accountId: res.account.id,
    hotelId: res.principal.hotel_id,
    branchId: res.principal.branch_id,
    hotelOwnerId: res.principal.hotel_owner_id,
    managedBranchIds: res.principal.managed_branch_ids ?? [],
    kind: "account",
    uiLocale: res.account.ui_locale ?? null,
  };
}

export function sessionFromGuestBind(res: GuestBindResponse, label: string): Session {
  return {
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    role: "guest",
    displayName: label.trim() || t("旅客"),
    accountId: res.guest_account_id,
    hotelId: res.hotel_id,
    branchId: res.branch_id,
    hotelOwnerId: null,
    managedBranchIds: [],
    kind: "guest",
    stayId: res.stay_id,
    roomId: res.room_id,
    uiLocale: res.ui_locale ?? null,
  };
}

export type SessionListener = (session: Session | null) => void;

/**
 * 登录态唯一真相源：内存 + 持久化 + 订阅。
 * HTTP 刷新 token、退出、被踢下线都只改这里，UI 订阅即可，不再靠 window 事件互相通知。
 */
export interface SessionStore {
  get(): Session | null;
  set(session: Session | null): void;
  /** 合并更新（刷新 token 时用），无登录态时忽略 */
  patch(partial: Partial<Session>): void;
  subscribe(listener: SessionListener): () => void;
}

export function createSessionStore(opts: {
  /** 持久化介质；null = 仅内存 */
  storage: KeyValueStorage | null;
  key: string;
}): SessionStore {
  const storage = opts.storage;
  const memory = createMemoryStorage();
  const listeners = new Set<SessionListener>();

  function read(): Session | null {
    try {
      const raw = (storage ?? memory).getItem(opts.key);
      return raw ? (JSON.parse(raw) as Session) : null;
    } catch {
      return null;
    }
  }

  let current: Session | null = read();

  function write(next: Session | null) {
    current = next;
    try {
      if (next) (storage ?? memory).setItem(opts.key, JSON.stringify(next));
      else (storage ?? memory).removeItem(opts.key);
    } catch {
      // 存储不可用时本窗口内存态仍然有效
    }
    for (const listener of listeners) listener(next);
  }

  return {
    get: () => current,
    set: (session) => write(session),
    patch: (partial) => {
      if (!current) return;
      write({ ...current, ...partial });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
