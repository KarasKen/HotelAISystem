import { Avatar } from "./Avatar";
import { useAiAvatarImages, useGuestAi, type Session } from "@hotel/client-core";

/** 对客 AI 单页（网页）：逻辑全在 client-core 的 useGuestAi，这里只负责布局与渲染 */
export function GuestAiSurface(props: {
  session: Session;
  onLogout: () => void;
  /** room | front_desk；播报 AI 不走本页 */
  aiKind?: string;
  /** 客房 AI：是否已开放住次；未开放时不连大模型 */
  stayOpen?: boolean | null;
  /** AI 的人设形象 id（没生成过则为空，界面用姓氏首字占位） */
  avatarId?: string | null;
}) {
  const ai = useGuestAi({
    session: props.session,
    aiKind: props.aiKind,
    stayOpen: props.stayOpen,
  });
  const notice = ai.currentNotice;
  const art = useAiAvatarImages(props.avatarId);

  return (
    <div className={`guest-ai-shell${ai.stayClosed ? " stay-closed" : ""}`} data-channel="web">
      <header className="guest-ai-head">
        <div className="guest-ai-identity">
          <Avatar className="guest-ai-avatar" url={art.iconUrl} text={ai.avatarLetter} gray={ai.stayClosed} />
          <div>
            <strong>{ai.title}</strong>
            <div className="muted">{ai.subtitle}</div>
          </div>
        </div>
        <div className="guest-ai-head-actions">
          <label className="guest-ai-voice-toggle">
            <input
              type="checkbox"
              checked={ai.voiceEnabled}
              disabled={ai.stayClosed}
              onChange={ai.toggleVoiceEnabled}
            />
            语音播报
          </label>
          <button type="button" className="linkish" onClick={props.onLogout}>
            退出
          </button>
        </div>
      </header>

      <div className="guest-ai-stage">
        <div className="guest-ai-messages">
          {ai.turns.map((turn) => (
            <div key={turn.id} className={`guest-ai-row ${turn.role === "guest" ? "mine" : ""}`}>
              {turn.role === "ai" ? (
                <Avatar
                  className="guest-ai-avatar mini"
                  url={art.iconUrl}
                  text={ai.avatarLetter}
                  gray={ai.stayClosed}
                />
              ) : null}
              <div className={`guest-ai-bubble ${turn.role}`}>{turn.body}</div>
            </div>
          ))}
          {ai.error ? <p className="error">{ai.error}</p> : null}
        </div>
        <aside
          className={`guest-ai-figure ${ai.speaking ? "speaking" : ""} ${ai.voiceInputOn ? "listening" : ""}`}
          aria-hidden="true"
        >
          {art.portraitUrl ? (
            <div className="guest-ai-portrait">
              <img
                src={art.portraitUrl}
                alt=""
                draggable={false}
                className={ai.stayClosed ? "avatar-gray" : undefined}
              />
              {ai.stayClosed ? <em>{ai.figureLabel}</em> : null}
            </div>
          ) : (
            <div className={`guest-ai-figure-card${ai.stayClosed ? " avatar-gray" : ""}`}>
              <span>{ai.avatarLetter}</span>
              <em>{ai.figureLabel}</em>
            </div>
          )}
        </aside>
      </div>

      {notice ? (
        <div className={`guest-ai-ticker ${notice.kind}`} role="status">
          <span className="guest-ai-ticker-label">{notice.label}</span>
          <span className="guest-ai-ticker-text">{notice.text}</span>
          {ai.notices.length > 1 ? (
            <span className="guest-ai-ticker-count">
              {ai.noticeIndex + 1}/{ai.notices.length}
            </span>
          ) : null}
        </div>
      ) : null}

      {ai.stayClosed ? (
        <div className="guest-ai-closed-banner" role="status">
          {ai.closedBannerText}
        </div>
      ) : (
        <form
          className="guest-ai-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void ai.send();
          }}
        >
          <textarea
            value={ai.text}
            onChange={(event) => ai.setText(event.target.value)}
            rows={2}
            placeholder={ai.placeholder}
          />
          <div className="guest-ai-composer-actions">
            {ai.voiceSupported ? (
              <button
                type="button"
                className={`ghost mic-toggle${ai.voiceInputOn ? " mic-on" : ""}`}
                disabled={ai.micDisabled}
                title="开房后语音服务已可接；此按钮只开/关麦克风，说完停顿约 1 秒自动发送"
                onClick={() => void ai.toggleVoiceInput()}
              >
                {ai.micButtonLabel}
              </button>
            ) : null}
            <button type="submit" className="primary" disabled={ai.sendDisabled}>
              发送
            </button>
          </div>
          {ai.voiceInputOn ? (
            <div className="guest-ai-mic-meter">
              <div className="muted">{ai.micInputText}</div>
              <div className="guest-ai-mic-meter-track">
                <div className="guest-ai-mic-meter-fill" style={{ width: `${ai.micLevelPercent}%` }} />
              </div>
              <div className="muted">{ai.micMeterHint}</div>
            </div>
          ) : ai.listenHint ? (
            <div className="muted">{ai.listenHint}</div>
          ) : null}
        </form>
      )}
    </div>
  );
}
