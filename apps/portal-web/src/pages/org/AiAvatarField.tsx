import { t, type AiAvatarState } from "@hotel/client-core";

/**
 * AI 形象：写一段外观描述 → 点「生成形象」→ 预览。
 * 没填的人设项（年龄 / 性别 / 身高 / 性格）会自动补上，房间号不会。生图会产生费用，只有点按钮才会生成。
 */
export function AiAvatarField(props: { avatar: AiAvatarState }) {
  const { avatar } = props;
  return (
    <div className="field-block">
      <span className="field-label">{t("AI 形象（二次元胸像立绘 + 头像，统一规格）")}</span>
      <textarea
        rows={3}
        maxLength={500}
        value={avatar.description}
        placeholder={t("描述外观，例如：黑色长发、戴细框眼镜、浅蓝色制服。可以留空，没填的人设项会自动补全")}
        onChange={(e) => avatar.setDescription(e.target.value)}
      />
      <div className="action-strip">
        <button type="button" className="primary" disabled={avatar.busy} onClick={() => void avatar.generate()}>
          {avatar.busy ? t("生成中…（约 10~40 秒）") : avatar.hasAvatar ? t("重新生成形象") : t("生成形象")}
        </button>
        {avatar.hasAvatar ? (
          <button type="button" className="action-chip" disabled={avatar.busy} onClick={avatar.clear}>
            {t("移除形象")}
          </button>
        ) : null}
      </div>
      {avatar.previewUrl ? (
        <div className="avatar-preview-row">
          <img className="avatar-preview" src={avatar.previewUrl} alt={t("AI 形象预览")} />
          {avatar.iconUrl ? (
            <div className="avatar-icon-preview">
              <img src={avatar.iconUrl} alt={t("AI 头像预览")} />
              <span className="muted">{t("头像（自动裁出）")}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {avatar.notice ? <p className="voice-notice">{avatar.notice}</p> : null}
      {avatar.error ? <p className="error">{avatar.error}</p> : null}
    </div>
  );
}
