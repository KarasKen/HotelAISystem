/** 支持的界面语言。顺序即设置里的显示顺序；名称一律用该语言自己的写法，任何人都认得出母语。 */
export const LOCALES = [
  { code: "en", nativeName: "English" },
  { code: "zh-CN", nativeName: "简体中文" }, // i18n-ignore
  { code: "zh-TW", nativeName: "繁體中文" }, // i18n-ignore
  { code: "ja", nativeName: "日本語" }, // i18n-ignore
  { code: "ko", nativeName: "한국어" },
  { code: "th", nativeName: "ภาษาไทย" },
  { code: "vi", nativeName: "Tiếng Việt" },
  { code: "id", nativeName: "Bahasa Indonesia" },
  { code: "es", nativeName: "Español" },
  { code: "fr", nativeName: "Français" },
  { code: "de", nativeName: "Deutsch" },
  { code: "it", nativeName: "Italiano" },
  { code: "pt", nativeName: "Português" },
  { code: "ru", nativeName: "Русский" },
] as const;

export type LocaleCode = (typeof LOCALES)[number]["code"];

export const DEFAULT_LOCALE: LocaleCode = "en";

/** 源码里的文案是简体中文，这门语言不需要字典 */
export const SOURCE_LOCALE: LocaleCode = "zh-CN";

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === "string" && LOCALES.some((item) => item.code === value);
}

export function localeNativeName(code: LocaleCode): string {
  return LOCALES.find((item) => item.code === code)?.nativeName ?? code;
}
