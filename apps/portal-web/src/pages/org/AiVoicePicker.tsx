import { t, tk, type AiVoicePickerState } from "@hotel/client-core";

const GENDER_TEXT = { female: tk("女声"), male: tk("男声"), other: tk("其他") } as const;

/**
 * 对客音色：外面常驻显示「当前音色」（名称 / 性别 / 场景 + 试听），点「更换音色」才展开选择面板。
 * 面板里：搜索 + 性别 / 场景筛选 + 分页列表 + 多语言试听；选定后自动收起，外面立刻显示新选的音色。
 * 列表来自后端目录（热更新）；试听同时验证音色，失效的会自动从列表消失。
 */
export function AiVoicePicker(props: {
  picker: AiVoicePickerState;
  value: string;
  onChange: (id: string) => void;
}) {
  const { picker, value, onChange } = props;
  const current = picker.selectedVoice;
  return (
    <div className="field-block">
      <span className="field-label">{t("对客音色")}</span>
      <div className="voice-current">
        <div className="voice-current-info">
          <strong>{picker.labelOf(value)}</strong>
          {current ? (
            <span className="muted">
              {t(GENDER_TEXT[current.gender])} · {current.scene}
            </span>
          ) : null}
        </div>
        <div className="voice-current-actions">
          <button
            type="button"
            className="voice-play"
            disabled={!value || picker.previewingId === value}
            onClick={() => void picker.preview(value)}
          >
            {picker.previewingId === value ? t("试听中…") : t("▶ 试听")}
          </button>
          <button
            type="button"
            className="action-chip"
            onClick={() => picker.setOpen(!picker.open)}
          >
            {picker.open ? t("收起") : t("更换音色")}
          </button>
        </div>
      </div>
      {picker.previewNotice && !picker.open ? <p className="voice-notice">{picker.previewNotice}</p> : null}

      {picker.open ? (
        <div className="voice-panel">
          <input
            value={picker.filter.query}
            placeholder={t("搜索音色名称 / 场景")}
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
              {t("全部场景")}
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
              <span className="muted">{t("试听语言")}</span>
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
          <div className="voice-list" role="listbox" aria-label={t("对客音色")}>
            {picker.pageVoices.map((voice) => (
              <div
                key={voice.id}
                role="option"
                aria-selected={voice.id === value}
                className={voice.id === value ? "voice-item selected" : "voice-item"}
              >
                <button
                  type="button"
                  className="voice-pick"
                  onClick={() => {
                    onChange(voice.id);
                    picker.setOpen(false);
                  }}
                >
                  <strong>
                    {voice.label}
                    {voice.id === value ? t("（当前）") : ""}
                  </strong>
                  <span className="muted">
                    {t(GENDER_TEXT[voice.gender])} · {voice.scene}
                  </span>
                </button>
                <button
                  type="button"
                  className="voice-play"
                  disabled={picker.previewingId === voice.id}
                  onClick={() => void picker.preview(voice.id)}
                >
                  {picker.previewingId === voice.id ? t("试听中…") : t("▶ 试听")}
                </button>
              </div>
            ))}
            {picker.loaded && picker.voices.length === 0 ? (
              <p className="muted">{t("没有符合条件的音色")}</p>
            ) : null}
          </div>
          {picker.pageCount > 1 ? (
            <div className="voice-pager">
              <button
                type="button"
                className="action-chip"
                disabled={!picker.hasPrevPage}
                onClick={() => picker.goPage(picker.page - 1)}
              >
                {t("上一页")}
              </button>
              <span className="muted">{picker.pageText}</span>
              <button
                type="button"
                className="action-chip"
                disabled={!picker.hasNextPage}
                onClick={() => picker.goPage(picker.page + 1)}
              >
                {t("下一页")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
