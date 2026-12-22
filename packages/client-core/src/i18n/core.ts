import { useSyncExternalStore } from "react";
import type { KeyValueStorage } from "../platform";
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
const listeners = new Set<() => void>();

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
  if (next === current) return;
  current = next;
  try {
    storage?.setItem(STORAGE_KEY, next);
  } catch {
    /* 存不下就只在本次会话生效 */
  }
  for (const fn of listeners) fn();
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
  try {
    const saved = next.getItem(STORAGE_KEY);
    if (isLocaleCode(saved)) current = saved;
  } catch {
    /* ignore */
  }
}

/** 订阅当前语言；应用根部用它作 key，切换语言后整棵界面按新语言重建 */
export function useLocale(): LocaleCode {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

/** BCP 47 语言标签，给 Intl / toLocaleString 用 */
export function intlLocale(): string {
  return current;
}
