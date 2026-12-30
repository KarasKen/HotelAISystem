/**
 * 平台适配层：各端（浏览器 / Expo）只需提供这几项原生能力，
 * 业务逻辑一律在 client-core 里，不再每端各写一份。
 */

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 弹窗类交互：逻辑层只说「要问什么」，由各端用自己的原生控件实现 */
export interface PlatformUi {
  /** 提示（无需返回） */
  alert(title: string, message?: string): void;
  /** 二次确认 */
  confirm(message: string): boolean | Promise<boolean>;
  /** 单行输入；取消返回 null */
  prompt(message: string, defaultValue?: string): string | null | Promise<string | null>;
  /** 密码输入（遮罩）；取消返回 null。未实现时退回普通 prompt */
  promptPassword?(message: string): string | null | Promise<string | null>;
}

export interface PlatformAdapter {
  ui: PlatformUi;
  /** 偏好存储（置顶、区域等）；无存储能力的环境传内存实现 */
  storage: KeyValueStorage;
  /**
   * 本机登录缓存（账号 / 密码 / 酒店 ID）。
   * 原生端应走系统加密存储；不传则退回 storage。
   */
  credentialStorage?: KeyValueStorage;
  /** 复制到剪贴板；不支持时返回 false */
  copyText(text: string): Promise<boolean>;
  /**
   * 安装新版本。安装包由各端自己下载并交给系统安装。
   * 网页版不传，发现新版本时刷新页面即可。
   */
  installUpdate?(pkg: { url: string; sha256: string | null }): Promise<void>;
  /** 当前安装包自己的版本号；不传则退回 CLIENT_APP_VERSION */
  appVersion?: string;
  /**
   * 换成服务器上刚发布的图标。电脑端改窗口和桌面快捷方式；
   * 手机桌面图标由系统锁在安装包里，这里只给打开后的界面用。
   */
  applyBrandIcon?(icon: { url: string; version: string }): Promise<void>;
}

/** 内存存储：无 localStorage 的环境（原生 App）兜底 */
export function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function readQuery(name: string): string | null {
  try {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

/** URL 里的 quick_account（多 iframe 快速登录看板） */
export function readQuickParam(name: string): string | null {
  return readQuery(name);
}

/**
 * quick-board 的多个同源 iframe 共享同一份 sessionStorage，
 * 登录态 key 必须按 quick_account 分开，否则后登录的账号会冲掉前面的 token。
 */
export function quickScopedKey(base: string): string {
  const quick = readQuery("quick_account");
  return quick ? `${base}:${quick}` : base;
}

/**
 * 登录态存储：
 * - iframe / quick_account 走 sessionStorage（多个同源 iframe 互不串 token）
 * - 普通页走 localStorage
 * - 无浏览器存储时返回 null（调用方退回内存）
 */
export function createBrowserSessionStorage(): KeyValueStorage | null {
  try {
    if (typeof window === "undefined") return null;
    const quick = readQuery("quick_account");
    if (quick || window.self !== window.top) {
      return typeof sessionStorage === "undefined" ? null : sessionStorage;
    }
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** 偏好存储（置顶/区域）：浏览器 localStorage，不可用则内存 */
export function createBrowserPrefsStorage(): KeyValueStorage {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* ignore */
  }
  return createMemoryStorage();
}

/** 浏览器剪贴板（含 execCommand 回退） */
export async function copyTextInBrowser(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    if (typeof document === "undefined") return false;
    const field = document.createElement("textarea");
    field.value = text;
    document.body.appendChild(field);
    field.select();
    document.execCommand("copy");
    field.remove();
    return true;
  } catch {
    return false;
  }
}

/** 浏览器原生弹窗（Vite 网页、Expo Web 都可用） */
export function createBrowserUi(): PlatformUi {
  return {
    alert: (title, message) => {
      window.alert(message ? `${title}\n${message}` : title);
    },
    confirm: (message) => window.confirm(message),
    prompt: (message, defaultValue) => window.prompt(message, defaultValue ?? ""),
  };
}
