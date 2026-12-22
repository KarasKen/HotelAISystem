import de from "./de";
import en from "./en";
import es from "./es";
import fr from "./fr";
import id from "./id";
import it from "./it";
import ja from "./ja";
import ko from "./ko";
import pt from "./pt";
import ru from "./ru";
import th from "./th";
import vi from "./vi";
import zhTW from "./zh-TW";
import type { LocaleCode } from "../locales";

/** 各语言字典：key 是简体中文原文。`pnpm i18n:check` 校验漏词。 */
export const CATALOGS: Partial<Record<LocaleCode, Record<string, string>>> = {
  en,
  "zh-TW": zhTW,
  ja,
  ko,
  th,
  vi,
  id,
  es,
  fr,
  de,
  it,
  pt,
  ru,
};
