/** 音色试听：服务端固定的多语种示范句（不接受客户端自定义文本，避免被拿来白嫖合成）。 */
export type AiVoicePreviewLanguage = {
  code: string;
  label: string;
  text: string;
};

export const AI_VOICE_PREVIEW_LANGUAGES: ReadonlyArray<AiVoicePreviewLanguage> = [
  {
    code: "zh",
    label: "中文",
    text: "您好，欢迎入住本酒店，我是您的专属智能管家，有任何需要请随时告诉我。",
  },
  {
    code: "en",
    label: "English",
    text: "Hello, welcome to our hotel. I'm your personal AI concierge, so please let me know if you need anything.",
  },
  {
    code: "ja",
    label: "日本語",
    text: "いらっしゃいませ。当ホテルへようこそ。ご用の際はいつでもお申し付けください。",
  },
  {
    code: "ko",
    label: "한국어",
    text: "안녕하세요, 저희 호텔에 오신 것을 환영합니다. 필요하신 것이 있으면 언제든지 말씀해 주세요.",
  },
  {
    code: "es",
    label: "Español",
    text: "Hola, bienvenido a nuestro hotel. Soy su conserje virtual; avíseme si necesita cualquier cosa.",
  },
  {
    code: "fr",
    label: "Français",
    text: "Bonjour, bienvenue dans notre hôtel. Je suis votre concierge virtuel, n'hésitez pas à me solliciter.",
  },
  {
    code: "de",
    label: "Deutsch",
    text: "Guten Tag, willkommen in unserem Hotel. Ich bin Ihr digitaler Concierge und helfe Ihnen gern weiter.",
  },
  {
    code: "ru",
    label: "Русский",
    text: "Здравствуйте, добро пожаловать в наш отель. Я ваш виртуальный консьерж, обращайтесь в любое время.",
  },
];

export const AI_VOICE_BASELINE_LANGUAGE = "zh";

export function findPreviewLanguage(code: string | undefined | null): AiVoicePreviewLanguage | null {
  const key = (code ?? AI_VOICE_BASELINE_LANGUAGE).trim().toLowerCase();
  return AI_VOICE_PREVIEW_LANGUAGES.find((item) => item.code === key) ?? null;
}
