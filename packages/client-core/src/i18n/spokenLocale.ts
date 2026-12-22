import { isLocaleCode, type LocaleCode } from "./locales";

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;
const THAI = /\p{Script=Thai}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;

const LATIN_LOCALES = new Set<LocaleCode>(["en", "es", "fr", "de", "it", "pt", "vi", "id"]);

/** 火山识别语种标签 / BCP 47 → 界面语言。方言归到简体中文。 */
const ASR_LOCALE: Record<string, LocaleCode> = {
  "zh-cn": "zh-CN",
  zh: "zh-CN",
  cmn: "zh-CN",
  "zh-tw": "zh-TW",
  "zh-hk": "zh-TW",
  yue: "zh-CN",
  "yue-cn": "zh-CN",
  "en-us": "en",
  en: "en",
  "ja-jp": "ja",
  ja: "ja",
  "ko-kr": "ko",
  ko: "ko",
  "th-th": "th",
  th: "th",
  "vi-vn": "vi",
  vi: "vi",
  "id-id": "id",
  id: "id",
  "es-mx": "es",
  "es-es": "es",
  es: "es",
  "fr-fr": "fr",
  fr: "fr",
  "de-de": "de",
  de: "de",
  "it-it": "it",
  it: "it",
  "pt-br": "pt",
  "pt-pt": "pt",
  pt: "pt",
  "ru-ru": "ru",
  ru: "ru",
  speech_mand: "zh-CN",
  speech_en: "en",
  speech_ja: "ja",
  speech_ko: "ko",
  speech_th: "th",
};

const LATIN_HINTS: Array<{ locale: LocaleCode; words: RegExp }> = [
  { locale: "es", words: /\b(hola|gracias|por favor|habitaci[oó]n|quiero|necesito|d[oó]nde)\b/i },
  { locale: "fr", words: /\b(bonjour|merci|s'il vous pla[iî]t|chambre|je veux|o[uù])\b/i },
  { locale: "de", words: /\b(hallo|danke|bitte|zimmer|ich|nicht|wo)\b/i },
  { locale: "it", words: /\b(ciao|grazie|per favore|camera|vorrei|dove)\b/i },
  { locale: "pt", words: /\b(ol[aá]|obrigad[oa]|por favor|quarto|quero|onde)\b/i },
  { locale: "vi", words: /\b(xin chào|cảm ơn|làm ơn|phòng|tôi|không)\b/i },
  { locale: "id", words: /\b(halo|terima kasih|tolong|kamar|saya|tidak)\b/i },
  { locale: "en", words: /\b(hello|hi|please|thanks|thank you|room|want|need|where|the|i|you|my|me)\b/i },
];

export function localeFromAsrTag(raw: string | null | undefined): LocaleCode | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/_/g, "-");
  if (!key || key === "other-langs" || key === "others") return null;
  if (ASR_LOCALE[key]) return ASR_LOCALE[key]!;
  if (key.startsWith("speech-dia-") || key.startsWith("speech_dia_")) return "zh-CN";
  const short = key.split("-")[0] ?? "";
  if (ASR_LOCALE[short]) return ASR_LOCALE[short]!;
  return isLocaleCode(raw) ? raw : null;
}

export function isLatinLocale(locale: LocaleCode): boolean {
  return LATIN_LOCALES.has(locale);
}

export function isLatinSpeech(text: string): boolean {
  const sample = text.trim();
  return Boolean(sample) && LATIN.test(sample) && !HAN.test(sample) && !KANA.test(sample) && !HANGUL.test(sample);
}

function detectFromText(text: string): LocaleCode | null {
  const sample = text.trim();
  if (!sample) return null;
  if (KANA.test(sample)) return "ja";
  if (HANGUL.test(sample)) return "ko";
  if (THAI.test(sample)) return "th";
  if (CYRILLIC.test(sample)) return "ru";
  if (HAN.test(sample)) return "zh-CN";
  if (!LATIN.test(sample)) return null;
  for (const hint of LATIN_HINTS) {
    if (hint.words.test(sample)) return hint.locale;
  }
  return null;
}

/**
 * 从客人刚说的字判断界面语言。
 * 文字系统已经能看出来时以文字为准，避免识别标签粘在上一句的中文上，英文就切不回去。
 * 拉丁语种之间才参考识别标签。
 */
export function detectSpokenLocale(text: string, asrLang?: string | null): LocaleCode | null {
  const fromText = detectFromText(text);
  const tagged = localeFromAsrTag(asrLang);
  // 文字已经能判断时以文字为准。识别标签可能还停在上一句的中文，或把西语误标成英语。
  if (fromText) return fromText;
  if (tagged && isLatinSpeech(text) && isLatinLocale(tagged)) return tagged;
  if (!text.trim()) return tagged;
  return null;
}
