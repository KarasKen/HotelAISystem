import type { KeyValueStorage } from "@hotel/client-core";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";

/** 登录态放系统加密存储。它没有同步删除，用空串表示没有 */
export function createSecureStorage(): KeyValueStorage {
  return {
    getItem: (key) => SecureStore.getItem(key) || null,
    setItem: (key, value) => SecureStore.setItem(key, value),
    removeItem: (key) => SecureStore.setItem(key, ""),
  };
}

/** 偏好和离线内容放应用私有目录，一个键一个文件，卸载时随应用清掉 */
export function createFileStorage(folder: string): KeyValueStorage {
  const dir = new Directory(Paths.document, folder);
  const fileOf = (key: string) => new File(dir, encodeURIComponent(key));
  return {
    getItem: (key) => {
      const file = fileOf(key);
      return file.exists ? file.textSync() : null;
    },
    setItem: (key, value) => {
      dir.create({ intermediates: true, idempotent: true });
      const file = fileOf(key);
      if (!file.exists) file.create();
      file.write(value);
    },
    removeItem: (key) => {
      const file = fileOf(key);
      if (file.exists) file.delete();
    },
  };
}
