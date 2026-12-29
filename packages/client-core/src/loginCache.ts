import type { KeyValueStorage } from "./platform";

/** 本机记住的一组登录信息：账号、密码、酒店 ID 必须成套取用 */
export type SavedLogin = {
  id: string;
  loginName: string;
  password: string;
  hotelPublicId: string;
  savedAt: number;
};

const STORAGE_KEY = "hotel_saved_logins";
const MAX_SAVED = 8;

export function savedLoginId(loginName: string, hotelPublicId: string): string {
  return JSON.stringify([loginName.trim().toLowerCase(), hotelPublicId.trim().toLowerCase()]);
}

function parseSaved(raw: string | null): SavedLogin[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const row = item as Partial<SavedLogin>;
        const loginName = typeof row.loginName === "string" ? row.loginName.trim() : "";
        const password = typeof row.password === "string" ? row.password : "";
        const hotelPublicId = typeof row.hotelPublicId === "string" ? row.hotelPublicId.trim() : "";
        if (!loginName || !password) return null;
        return {
          id: savedLoginId(loginName, hotelPublicId),
          loginName,
          password,
          hotelPublicId,
          savedAt: typeof row.savedAt === "number" ? row.savedAt : 0,
        } satisfies SavedLogin;
      })
      .filter((item): item is SavedLogin => Boolean(item))
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_SAVED);
  } catch {
    return [];
  }
}

export function listSavedLogins(storage: KeyValueStorage): SavedLogin[] {
  return parseSaved(storage.getItem(STORAGE_KEY));
}

export function rememberSavedLogin(
  storage: KeyValueStorage,
  input: { loginName: string; password: string; hotelPublicId: string },
): SavedLogin[] {
  const loginName = input.loginName.trim();
  const password = input.password;
  const hotelPublicId = input.hotelPublicId.trim();
  if (!loginName || !password) return listSavedLogins(storage);
  const id = savedLoginId(loginName, hotelPublicId);
  const next: SavedLogin[] = [
    { id, loginName, password, hotelPublicId, savedAt: Date.now() },
    ...listSavedLogins(storage).filter((item) => item.id !== id),
  ].slice(0, MAX_SAVED);
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function forgetSavedLogin(storage: KeyValueStorage, id: string): SavedLogin[] {
  const next = listSavedLogins(storage).filter((item) => item.id !== id);
  if (next.length) storage.setItem(STORAGE_KEY, JSON.stringify(next));
  else storage.removeItem(STORAGE_KEY);
  return next;
}
