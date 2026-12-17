import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 表单草稿缓存：按 key 把输入内容存在内存里。
 * 切到别的页面再回来（组件卸载后重新挂载），表单内容仍在；刷新页面或退出登录后清空。
 * 只放内存，不落盘，所以初始密码这类敏感输入不会写进本地存储。
 */
const draftStore = new Map<string, unknown>();

export type DraftSetter<T> = (next: T | ((prev: T) => T)) => void;

export function useDraftState<T>(key: string, initial: T): [T, DraftSetter<T>] {
  const [value, setValue] = useState<T>(() =>
    draftStore.has(key) ? (draftStore.get(key) as T) : initial,
  );
  const keyRef = useRef(key);

  // key 变了（例如换了账号 / 换了正在编辑的对象）：换成该 key 自己的草稿
  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    setValue(draftStore.has(key) ? (draftStore.get(key) as T) : initial);
    // initial 只在 key 切换时用一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const set = useCallback<DraftSetter<T>>((next) => {
    setValue((prev) => {
      const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      draftStore.set(keyRef.current, resolved);
      return resolved;
    });
  }, []);

  return [value, set];
}

/** 清掉草稿：不传前缀=全部（退出登录时用），传前缀=只清这一类 */
export function clearDrafts(prefix?: string) {
  if (!prefix) {
    draftStore.clear();
    return;
  }
  for (const key of [...draftStore.keys()]) {
    if (key.startsWith(prefix)) draftStore.delete(key);
  }
}
