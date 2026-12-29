import { useCallback, useEffect, useState } from "react";
import { usePlatform } from "../client";
import type { KeyValueStorage } from "../platform";
import { parseStringArray } from "./helpers";

const regionKey = (accountId: string) => `hotel_region_${accountId}`;
const pinKey = (accountId: string) => `hotel_pin_${accountId}`;

function safeGet(storage: KeyValueStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: KeyValueStorage, key: string, value: string) {
  try {
    storage.setItem(key, value);
  } catch {
    // 存储不可用时偏好仍在本次会话内生效
  }
}

/** 区域与置顶偏好（按账号持久化到 PlatformAdapter.storage） */
export function useChatPrefs(accountId: string) {
  const { storage } = usePlatform();
  const [region, setRegionState] = useState<string>(() => safeGet(storage, regionKey(accountId)) || "all");
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => parseStringArray(safeGet(storage, pinKey(accountId))));

  // 账号切换时重新读取偏好
  useEffect(() => {
    const saved = safeGet(storage, regionKey(accountId));
    if (saved) setRegionState(saved);
    setPinnedKeys(parseStringArray(safeGet(storage, pinKey(accountId))));
  }, [accountId, storage]);

  /** 设置并持久化区域 */
  const setRegion = useCallback(
    (next: string) => {
      setRegionState(next);
      safeSet(storage, regionKey(accountId), next);
    },
    [accountId, storage],
  );

  const togglePin = useCallback(
    (sessionKey: string) => {
      setPinnedKeys((prev) => {
        const next = prev.includes(sessionKey)
          ? prev.filter((key) => key !== sessionKey)
          : [sessionKey, ...prev];
        safeSet(storage, pinKey(accountId), JSON.stringify(next));
        return next;
      });
    },
    [accountId, storage],
  );

  return { region, setRegion, pinnedKeys, togglePin };
}
