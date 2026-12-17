import { useCallback, useEffect, useRef, useState } from "react";
import { useApi, type ApiFn } from "../client";

type IconsResponse = { items: Array<{ avatar_id: string; data_url: string }> };

/** 头像小图一旦生成就不会变（换头像 = 换 id），按 id 缓存在内存里 */
const cache = new Map<string, string>();
/** 服务端没返回的 id（已删除 / 无权限）本次运行内不再重复请求 */
const missing = new Set<string>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const listener of listeners) listener();
}

/** 直接写入缓存（自己刚上传的头像，不用再下载一遍） */
export function primeAvatarIcon(avatarId: string, dataUrl: string) {
  cache.set(avatarId, dataUrl);
  missing.delete(avatarId);
  notify();
}

async function flush(api: ApiFn) {
  flushTimer = null;
  const ids = [...pending];
  pending.clear();
  for (let i = 0; i < ids.length; i += 60) {
    const chunk = ids.slice(i, i + 60);
    try {
      const res = await api<IconsResponse>("/v1/avatars/icons", {
        method: "POST",
        body: { avatar_ids: chunk },
      });
      const got = new Set<string>();
      for (const item of res.items) {
        cache.set(item.avatar_id, item.data_url);
        got.add(item.avatar_id);
      }
      for (const id of chunk) if (!got.has(id)) missing.add(id);
    } catch {
      /* 取不到就用文字头像，不打断聊天；下次列表变化会再试 */
    }
  }
  notify();
}

function request(api: ApiFn, ids: string[]) {
  let added = false;
  for (const id of ids) {
    if (cache.has(id) || missing.has(id) || pending.has(id)) continue;
    pending.add(id);
    added = true;
  }
  if (added && !flushTimer) flushTimer = setTimeout(() => void flush(api), 30);
}

/**
 * 批量取头像小图：把当前界面上用到的所有 avatar_id 传进来，返回 `urlOf(id)`。
 * 没有头像 / 还没加载好时返回 null，界面回落到文字头像。
 * 同一时刻的多个 id 合并成一次请求。
 */
export function useAvatarIcons(ids: ReadonlyArray<string | null | undefined>): (id: string | null | undefined) => string | null {
  const api = useApi();
  const [, setTick] = useState(0);
  const key = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort().join(",");
  const keyRef = useRef(key);
  keyRef.current = key;

  useEffect(() => {
    const listener = () => setTick((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (key) request(api, key.split(","));
  }, [api, key]);

  return useCallback((id) => (id ? (cache.get(id) ?? null) : null), []);
}
