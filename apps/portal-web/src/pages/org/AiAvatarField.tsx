import { t, type AiAvatarState } from "@hotel/client-core";

/**
 * AI 形象：写一段外观描述 → 点「生成形象」→ 预览。
 * 有立绘后可再生成 Idle / Speaking 循环动画，可预览、重做、删除。
 * 没填的人设项（年龄 / 性别 / 身高 / 性格）会自动补上，房间号不会。生图会产生费用，只有点按钮才会生成。
 */
export function AiAvatarField(props: { avatar: AiAvatarState }) {
  const { avatar } = props;
  const locked = avatar.busy || Boolean(avatar.animBusy);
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
        <button type="button" className="primary" disabled={locked} onClick={() => void avatar.generate()}>
          {avatar.busy ? t("生成中…（约 10~40 秒）") : avatar.hasAvatar ? t("重新生成形象") : t("生成形象")}
        </button>
        {avatar.hasAvatar ? (
          <button type="button" className="action-chip" disabled={locked} onClick={avatar.clear}>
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
      {avatar.hasAvatar ? (
        <div className="avatar-anim-block">
          <div className="action-strip">
            <button
              type="button"
              className="primary"
              disabled={locked}
              onClick={() => void avatar.generateAnims()}
            >
              {avatar.animBusy === "all" || avatar.animBusy === "idle" || avatar.animBusy === "speaking"
                ? avatar.animProgress ||
                  (avatar.animBusy === "speaking"
                    ? t("正在生成说话动画…")
                    : t("正在生成待机动画…"))
                : avatar.hasAnims
                  ? t("重新生成动画")
                  : t("生成动画")}
            </button>
            {avatar.hasAnims ? (
              <button
                type="button"
                className="action-chip"
                disabled={locked}
                onClick={() => void avatar.clearAnims()}
              >
                {t("删除动画")}
              </button>
            ) : null}
          </div>
          {avatar.animBusy ? (
            <p className="muted">
              {avatar.animProgress || t("动画要连续画好几帧，通常需要 1～3 分钟，请稍候，不要离开这一页。")}
            </p>
          ) : null}
          {avatar.idleUrl || avatar.speakingUrl ? (
            <div className="avatar-preview-row">
              {avatar.idleUrl ? (
                <div className="avatar-anim-preview">
                  <img className="avatar-preview" src={avatar.idleUrl} alt={t("待机动画预览")} />
                  <span className="muted">{t("待机动画 Idle（眨眼）")}</span>
                  <div className="action-strip">
                    <button
                      type="button"
                      className="action-chip"
                      disabled={locked}
                      onClick={() => void avatar.refreshAnim("idle")}
                    >
                      {avatar.animBusy === "idle" ? t("正在生成待机动画…") : t("刷新动画")}
                    </button>
                    <button
                      type="button"
                      className="action-chip"
                      disabled={locked}
                      onClick={() => void avatar.clearAnims("idle")}
                    >
                      {t("删除动画")}
                    </button>
                  </div>
                </div>
              ) : null}
              {avatar.speakingUrl ? (
                <div className="avatar-anim-preview">
                  <img className="avatar-preview" src={avatar.speakingUrl} alt={t("说话动画预览")} />
                  <span className="muted">{t("说话动画 Speaking（动嘴）")}</span>
                  <div className="action-strip">
                    <button
                      type="button"
                      className="action-chip"
                      disabled={locked}
                      onClick={() => void avatar.refreshAnim("speaking")}
                    >
                      {avatar.animBusy === "speaking" ? t("正在生成说话动画…") : t("刷新动画")}
                    </button>
                    <button
                      type="button"
                      className="action-chip"
                      disabled={locked}
                      onClick={() => void avatar.clearAnims("speaking")}
                    >
                      {t("删除动画")}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="muted">{t("生成动画后，对客平时播放待机眨眼，说话时播放动嘴；没有动画就只显示立绘。")}</p>
          )}
        </div>
      ) : null}
      {avatar.notice ? <p className="voice-notice">{avatar.notice}</p> : null}
      {avatar.error ? <p className="error">{avatar.error}</p> : null}
    </div>
  );
}
