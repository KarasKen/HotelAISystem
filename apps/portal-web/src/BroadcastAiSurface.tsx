import { t, useBroadcastAi, type Session } from "@hotel/client-core";
import { LanguageSelect } from "./LanguagePicker";

/**
 * 播报 AI（网页）：任务列表与其它账号看板字段一致；逻辑全在 client-core 的 useBroadcastAi。
 */
export function BroadcastAiSurface(props: { session: Session; onLogout: () => void }) {
  const ai = useBroadcastAi(props.session);

  return (
    <div className="guest-ai-shell broadcast-ai" data-channel="web">
      <header className="guest-ai-top">
        <div>
          <strong>{ai.title}</strong>
          <div className="muted">{ai.subtitle}</div>
        </div>
        <div className="guest-ai-actions">
          <LanguageSelect />
          <label className="muted">
            <input type="checkbox" checked={ai.voiceEnabled} onChange={ai.toggleVoiceEnabled} /> {t("语音播报")}
          </label>
          <button type="button" onClick={props.onLogout}>
            {t("退出")}
          </button>
        </div>
      </header>

      <div className="broadcast-banner" role="status">
        {ai.bannerText}
        {ai.lastAnnounced ? <div className="muted">{t("最近播报：{text}", { text: ai.lastAnnounced })}</div> : null}
        {ai.error ? <p className="error">{ai.error}</p> : null}
      </div>

      <main className="broadcast-task-list wx-task-list">
        <h3>{ai.sectionTitle}</h3>
        {ai.rows.length === 0 ? <p className="muted">{ai.emptyText}</p> : null}
        {ai.rows.map((row) => (
          <article key={row.id} className="wx-task-row">
            <span className="wx-task-identity" title={row.aiName || row.aiHint} aria-label={row.aiHint}>
              <span className="wx-task-avatar">{row.aiInitial}</span>
              <em className="wx-task-username">{row.aiNameText}</em>
            </span>
            <span className={`wx-task-room-badge${row.room ? "" : " missing"}`}>
              <strong>{row.room ?? "—"}</strong>
              <em>{row.roomLabel}</em>
            </span>
            <div className="wx-task-main">
              <div className="wx-task-title">
                <strong className="wx-task-branch">{row.branchText}</strong>
                <span className="wx-task-status">{row.statusText}</span>
              </div>
              <div className="wx-task-meta">
                {row.metaParts.map((part, index) => (
                  <span key={`${index}-${part}`}>{part}</span>
                ))}
              </div>
              {row.summary ? <p className="wx-task-summary">{row.summary}</p> : null}
            </div>
          </article>
        ))}
      </main>
    </div>
  );
}
