import { useSyncExternalStore } from "react";
import { readQuickParam, type KeyValueStorage } from "../platform";
import { CATALOGS } from "./catalogs";
import { DEFAULT_LOCALE, isLocaleCode, SOURCE_LOCALE, type LocaleCode } from "./locales";

/**
 * 界面多语言：源码里直接写简体中文原文，`t("原文")` 按当前语言查字典。
 * 查不到时先回落英文，再回落原文，所以漏翻也不会出现空白。
 *
 * - `t()` 只能在渲染/事件里调用，不要在模块顶层求值（那时语言还没读出来）。
 * - 参数用 `{name}` 占位：`t("新密码至少 {n} 位", { n: 6 })`。
 * - 映射表、常量等要延后翻译的原文用 `tk("原文")` 标记，用时再 `t(value)`。
 * - `t` / `tk` 的第一个参数必须是字面量，`scripts/i18n-check.mjs` 靠它收集词条。
 */

export type TranslateParams = Record<string, string | number>;

const STORAGE_KEY = "hotel_locale";

let current: LocaleCode = DEFAULT_LOCALE;
let storage: KeyValueStorage | null = null;
/** 登录后按账号分开记，避免同一站点的多个账号页互相覆盖 */
let accountScope: string | null = null;
let persistHandler: ((locale: LocaleCode) => void) | null = null;
let tiedToAccount = false;
const listeners = new Set<() => void>();

function localeStorageKey(): string {
  return accountScope ? `${STORAGE_KEY}:${accountScope}` : STORAGE_KEY;
}

function readSavedLocale(): LocaleCode | null {
  if (!storage) return null;
  try {
    const saved = storage.getItem(localeStorageKey());
    return isLocaleCode(saved) ? saved : null;
  } catch {
    return null;
  }
}

function writeSavedLocale(next: LocaleCode): void {
  try {
    storage?.setItem(localeStorageKey(), next);
  } catch {
    /* 存不下就只在本次会话生效 */
  }
}

function applyLocale(next: LocaleCode, persist: boolean): void {
  if (next === current) {
    writeSavedLocale(next);
    if (persist) persistHandler?.(next);
    return;
  }
  current = next;
  writeSavedLocale(next);
  for (const fn of listeners) fn();
  if (persist) persistHandler?.(next);
}

function interpolate(text: string, params?: TranslateParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole,
  );
}

export function t(source: string, params?: TranslateParams): string {
  if (!source) return source;
  if (current === SOURCE_LOCALE) return interpolate(source, params);
  const text = CATALOGS[current]?.[source] ?? CATALOGS[DEFAULT_LOCALE]?.[source] ?? source;
  return interpolate(text, params);
}

/** 只做标记、原样返回：给映射表/常量里的原文登记词条，显示时再交给 `t()` */
export function tk<S extends string>(source: S): S {
  return source;
}

export function getLocale(): LocaleCode {
  return current;
}

export function setLocale(next: LocaleCode): void {
  applyLocale(next, true);
}

/** 采用账号或缓存里的语言，不再回写服务器 */
export function adoptLocale(next: LocaleCode): void {
  applyLocale(next, false);
}

/**
 * 把本地缓存切到指定账号。
 * tied：已经登录时为 true，提示文案才会说「记在本账号上」。
 * 快速登录页在登录完成前也可以先按 URL 里的账号分开缓存。
 */
export function bindLocaleAccount(accountId: string | null, tied = Boolean(accountId)): void {
  accountScope = accountId;
  tiedToAccount = tied;
  const saved = readSavedLocale();
  if (saved) adoptLocale(saved);
}

export function setLocalePersistHandler(handler: ((locale: LocaleCode) => void) | null): void {
  persistHandler = handler;
}

export function isLocaleTiedToAccount(): boolean {
  return tiedToAccount;
}

export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 由 createHotelClient 接上平台偏好存储，读出上次选的语言 */
export function bindLocaleStorage(next: KeyValueStorage): void {
  storage = next;
  // 快速登录看板的多个 iframe 同源，启动时就按账号分开，避免读到别人刚写下的语言
  accountScope = readQuickParam("quick_account");
  const saved = readSavedLocale();
  if (saved) current = saved;
}

/** 订阅当前语言；应用根部用它作 key，切换语言后整棵界面按新语言重建 */
export function useLocale(): LocaleCode {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

/** BCP 47 语言标签，给 Intl / toLocaleString 用 */
export function intlLocale(): string {
  return current;
}
