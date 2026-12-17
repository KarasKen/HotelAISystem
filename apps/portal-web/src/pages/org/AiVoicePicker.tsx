import type { AiVoicePickerState } from "@hotel/client-core";

const GENDER_TEXT = { female: "女声", male: "男声", other: "其他" } as const;

/**
 * 对客音色选择：搜索 + 性别 / 场景筛选 + 可滚动列表 + 多语言试听。
 * 列表来自后端目录（热更新）；试听同时验证音色，失效的会自动从列表消失。
 */
export function AiVoicePicker(props: {
  picker: AiVoicePickerState;
  value: string;
  onChange: (id: string) => void;
}) {
  const { picker, value, onChange } = props;
  return (
    <div className="field-block">
      <span className="field-label">对客音色（当前：{picker.labelOf(value)}）</span>
      <input
        value={picker.filter.query}
        placeholder="搜索音色名称 / 场景"
        onChange={(e) => picker.setQuery(e.target.value)}
      />
      <div className="chip-row">
        {picker.genderOptions.map((item) => (
          <button
            key={item.id}
            type="button"
            className={picker.filter.gender === item.id ? "filter-chip active" : "filter-chip"}
            onClick={() => picker.setGender(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="chip-row">
        <button
          type="button"
          className={picker.filter.scene === "all" ? "filter-chip active" : "filter-chip"}
          onClick={() => picker.setScene("all")}
        >
          全部场景
        </button>
        {picker.scenes.map((scene) => (
          <button
            key={scene}
            type="button"
            className={picker.filter.scene === scene ? "filter-chip active" : "filter-chip"}
            onClick={() => picker.setScene(scene)}
          >
            {scene}
          </button>
        ))}
      </div>
      {picker.languages.length > 0 ? (
        <>
          <span className="muted">试听语言</span>
          <div className="chip-row">
            {picker.languages.map((lang) => (
              <button
                key={lang.code}
                type="button"
                className={picker.previewLanguage === lang.code ? "filter-chip active" : "filter-chip"}
                onClick={() => picker.setPreviewLanguage(lang.code)}
              >
                {lang.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <p className="muted">{picker.countText}</p>
      {picker.previewNotice ? <p className="voice-notice">{picker.previewNotice}</p> : null}
      <div className="voice-list" role="listbox" aria-label="对客音色">
        {picker.voices.map((voice) => (
          <div
            key={voice.id}
            role="option"
            aria-selected={voice.id === value}
            className={voice.id === value ? "voice-item selected" : "voice-item"}
          >
            <button type="button" className="voice-pick" onClick={() => onChange(voice.id)}>
              <strong>{voice.label}</strong>
              <span className="muted">
                {GENDER_TEXT[voice.gender]} · {voice.scene}
              </span>
            </button>
            <button
              type="button"
              className="voice-play"
              disabled={picker.previewingId === voice.id}
              onClick={() => void picker.preview(voice.id)}
            >
              {picker.previewingId === voice.id ? "试听中…" : "▶ 试听"}
            </button>
          </div>
        ))}
        {picker.loaded && picker.voices.length === 0 ? (
          <p className="muted">没有符合条件的音色</p>
        ) : null}
      </div>
    </div>
  );
}
