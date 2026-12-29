import { getLocale, isLocaleTiedToAccount, setLocale, t, useLocale } from "./core";
import { LOCALES, localeNativeName, type LocaleCode } from "./locales";

export type LanguageOption = { code: LocaleCode; label: string; selected: boolean };

export type LanguageSettingState = {
  /** 设置区标题；非英文界面时带上英文 "Language"，看不懂当前语言的人也能找回来 */
  title: string;
  hint: string;
  current: LocaleCode;
  currentName: string;
  options: LanguageOption[];
  select: (code: LocaleCode) => void;
};

/**
 * 每门语言都用自己的写法列出，选中即生效；登录后记在账号上，未登录记在本设备。
 * fromSettings：在个人设置里切换时传 true，界面重建后回到个人设置；登录页、客房页不用传。
 */
export function useLanguageSetting(opts: { fromSettings?: boolean } = {}): LanguageSettingState {
  const fromSettings = opts.fromSettings === true;
  const current = useLocale();
  const local = t("界面语言");
  return {
    title: current === "en" ? local : `${local} · Language`,
    hint: isLocaleTiedToAccount()
      ? t("切换后整个界面立即改用该语言，并记在本账号上。")
      : t("切换后整个界面立即改用该语言，并记在本设备上。"),
    current,
    currentName: localeNativeName(current),
    options: LOCALES.map((item) => ({
      code: item.code,
      label: item.nativeName,
      selected: item.code === current,
    })),
    select: (code) => {
      if (code === getLocale()) return;
      if (fromSettings) resumeToPersonalSettings = true;
      setLocale(code);
    },
  };
}

/**
 * 切换语言时应用根部会整棵重建界面，原地停留的页面状态会丢。
 * 这里记一下"刚在设置里切了语言"，设置页重建后读一次，直接回到个人设置。
 */
let resumeToPersonalSettings = false;

/** 读一次就清掉 */
export function consumeLocaleResume(): boolean {
  const pending = resumeToPersonalSettings;
  resumeToPersonalSettings = false;
  return pending;
}

/** 只看不清：工作台据此决定重建后先停在设置页 */
export function peekLocaleResume(): boolean {
  return resumeToPersonalSettings;
}
