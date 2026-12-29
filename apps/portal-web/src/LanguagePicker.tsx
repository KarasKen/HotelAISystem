import { useLanguageSetting, type LocaleCode } from "@hotel/client-core";
import { GlobeIcon } from "./icons";

/** 紧凑版：地球图标 + 原生下拉，放在登录页、客房页头部 */
export function LanguageSelect(props: { className?: string }) {
  const lang = useLanguageSetting();
  return (
    <label className={`lang-select${props.className ? ` ${props.className}` : ""}`} title={lang.title}>
      <GlobeIcon size={18} />
      <select
        aria-label={lang.title}
        value={lang.current}
        onChange={(event) => lang.select(event.target.value as LocaleCode)}
      >
        {lang.options.map((item) => (
          <option key={item.code} value={item.code}>
            {item.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 个人设置里的语言区：每门语言一个按钮，当前语言高亮 */
export function LanguagePanel() {
  const lang = useLanguageSetting({ fromSettings: true });
  return (
    <section className="panel">
      <h3 className="lang-panel-title">
        <GlobeIcon size={20} />
        {lang.title}
      </h3>
      <p className="muted">{lang.hint}</p>
      <div className="lang-grid" role="radiogroup" aria-label={lang.title}>
        {lang.options.map((item) => (
          <button
            key={item.code}
            type="button"
            role="radio"
            aria-checked={item.selected}
            lang={item.code}
            className={`lang-option${item.selected ? " selected" : ""}`}
            onClick={() => lang.select(item.code)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </section>
  );
}
