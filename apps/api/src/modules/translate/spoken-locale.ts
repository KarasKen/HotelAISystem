import { UI_LOCALES, type UiLocale } from "./locale";

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;
const THAI = /\p{Script=Thai}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const LATIN = /\p{Script=Latin}/u;

const LATIN_LOCALES = new Set<UiLocale>(["en", "es", "fr", "de", "it", "pt", "vi", "id"]);

const LATIN_HINTS: Array<{ locale: UiLocale; words: RegExp }> = [
  { locale: "es", words: /\b(hola|gracias|por favor|habitaci[oó]n|quiero|necesito|d[oó]nde)\b/i },
  { locale: "fr", words: /\b(bonjour|merci|s'il vous pla[iî]t|chambre|je veux|o[uù])\b/i },
  { locale: "de", words: /\b(hallo|danke|bitte|zimmer|ich|nicht|wo)\b/i },
  { locale: "it", words: /\b(ciao|grazie|per favore|camera|vorrei|dove)\b/i },
  { locale: "pt", words: /\b(ol[aá]|obrigad[oa]|por favor|quarto|quero|onde)\b/i },
  { locale: "vi", words: /\b(xin chào|cảm ơn|làm ơn|phòng|tôi|không)\b/i },
  { locale: "id", words: /\b(halo|terima kasih|tolong|kamar|saya|tidak)\b/i },
  { locale: "en", words: /\b(hello|hi|please|thanks|thank you|room|want|need|where|the|i|you|my|me)\b/i },
];

function isLatinLocale(locale: UiLocale): boolean {
  return LATIN_LOCALES.has(locale);
}

/** 客人这句话能看出语言时返回界面语言代码；看不出则 null，交给界面语言兜底。 */
export function detectSpokenLocale(text: string, uiLocale?: UiLocale | null): UiLocale | null {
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
  // 中文界面上突然出现拉丁字母，按英语处理，避免回复又被翻回中文
  if (uiLocale && !isLatinLocale(uiLocale)) return "en";
  return null;
}

export function isUiLocale(value: string): value is UiLocale {
  return (UI_LOCALES as readonly string[]).includes(value);
}
