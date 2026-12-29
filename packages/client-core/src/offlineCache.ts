import type { ApiQuery } from "@hotel/api-client";
import type { KeyValueStorage } from "./platform";

/**
 * 本机离线缓存：服务器连不上时，用上一次成功读到的内容撑住正常页面。
 * 只缓存下面列出的读取接口；发送、开房、退房等操作不在此列，断网时如实报错。
 * 退出登录或换账号时整份清掉。
 */

const INDEX_KEY = "hotel_offline_index";
const ENTRY_PREFIX = "hotel_offline_";
/** 单条上限。超过的（例如带大图的应答）不缓存 */
const MAX_ENTRY_CHARS = 300_000;
/** 总量上限，给浏览器 localStorage 的 5MB 配额留余量 */
const MAX_TOTAL_CHARS = 1_800_000;

const CACHEABLE: ReadonlyArray<{ method: string; path: RegExp }> = [
  { method: "GET", path: /^\/v1\/billing\/entitlement$/ },
  { method: "GET", path: /^\/v1\/ai\/(me|guest-history)$/ },
  { method: "GET", path: /^\/v1\/tasks$/ },
  { method: "GET", path: /^\/v1\/chat\/inbox$/ },
  { method: "GET", path: /^\/v1\/chat\/conversations\/[^/]+\/(messages|context)$/ },
  // 打开单聊是「没有就建、有就取」，同一个人每次返回同一个会话
  { method: "POST", path: /^\/v1\/chat\/direct$/ },
];

export type OfflineRequest = { method: string; path: string; query?: ApiQuery; body?: unknown };

export interface OfflineCache {
  accepts(req: OfflineRequest): boolean;
  read<T>(accountId: string, req: OfflineRequest): { value: T } | null;
  write(accountId: string, req: OfflineRequest, value: unknown): void;
  clear(): void;
}

/** 53 位字符串散列（cyrb53），只用来把请求变成短而合法的存储键 */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function entryKey(accountId: string, req: OfflineRequest): string {
  const query = Object.entries(req.query ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return ENTRY_PREFIX + hash(JSON.stringify([accountId, req.method, req.path, query, req.body ?? null]));
}

export function createOfflineCache(storage: KeyValueStorage): OfflineCache {
  /** 键 → 字符数，按最近写入排序（最旧在前） */
  let index: Map<string, number> | null = null;
  /** 上次写入的内容。轮询结果没变时不碰磁盘 */
  const lastText = new Map<string, string>();

  function loadIndex(): Map<string, number> {
    if (index) return index;
    index = new Map();
    try {
      const raw = storage.getItem(INDEX_KEY);
      if (raw) index = new Map(JSON.parse(raw) as Array<[string, number]>);
    } catch {
      /* 索引坏了就当没有缓存 */
    }
    return index;
  }

  function saveIndex() {
    storage.setItem(INDEX_KEY, JSON.stringify([...loadIndex()]));
  }

  function drop(key: string) {
    loadIndex().delete(key);
    lastText.delete(key);
    storage.removeItem(key);
  }

  return {
    accepts: (req) => CACHEABLE.some((rule) => rule.method === req.method && rule.path.test(req.path)),

    read: <T>(accountId: string, req: OfflineRequest) => {
      try {
        const raw = storage.getItem(entryKey(accountId, req));
        return raw === null ? null : { value: JSON.parse(raw) as T };
      } catch {
        return null;
      }
    },

    write: (accountId, req, value) => {
      const key = entryKey(accountId, req);
      try {
        const text = JSON.stringify(value);
        if (text === undefined || lastText.get(key) === text) return;
        const sizes = loadIndex();
        if (text.length > MAX_ENTRY_CHARS) {
          if (sizes.has(key)) {
            drop(key);
            saveIndex();
          }
          return;
        }
        sizes.delete(key);
        let total = text.length;
        for (const size of sizes.values()) total += size;
        for (const [oldKey, size] of [...sizes]) {
          if (total <= MAX_TOTAL_CHARS) break;
          drop(oldKey);
          total -= size;
        }
        sizes.set(key, text.length);
        // 先记索引再写正文：中途被杀也不会留下清不掉的条目
        saveIndex();
        storage.setItem(key, text);
        lastText.set(key, text);
      } catch {
        /* 存不下不影响在线使用 */
      }
    },

    clear: () => {
      try {
        for (const key of [...loadIndex().keys()]) drop(key);
        storage.removeItem(INDEX_KEY);
      } catch {
        /* ignore */
      }
      index = new Map();
      lastText.clear();
    },
  };
}
