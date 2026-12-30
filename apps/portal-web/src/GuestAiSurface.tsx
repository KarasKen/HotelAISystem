import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Avatar } from "./Avatar";
import { MicIcon, SendIcon, SpeakerIcon } from "./icons";
import { LanguageSelect } from "./LanguagePicker";
import {
  buildChatTimelineRows,
  isChatComposerSendKey,
  t,
  pickGuestFigureUrl,
  useAiAvatarImages,
  useChatMessageWindow,
  useChatStickState,
  useGuestAi,
  useLocale,
  type Session,
} from "@hotel/client-core";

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
  useLocale();
  const ai = useGuestAi({
    session: props.session,
    aiKind: props.aiKind,
    stayOpen: props.stayOpen,
  });
  const notice = ai.currentNotice;
  const art = useAiAvatarImages(props.avatarId);
  const figureUrl = pickGuestFigureUrl(art, ai.speaking);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useChatStickState();
  const threadKey = `${props.session.accountId}:${props.session.roomId ?? ""}:${props.stayOpen ? "open" : "closed"}`;
  const windowed = useChatMessageWindow(ai.turns.length, threadKey);
  const rows = useMemo(
    () => buildChatTimelineRows(ai.turns, windowed.visibleStart),
    [ai.turns, windowed.visibleStart],
  );
  const lastId = ai.turns[ai.turns.length - 1]?.id ?? "";
  const lastBody = ai.turns[ai.turns.length - 1]?.body ?? "";

  function pinBottom() {
    const el = listRef.current;
    if (el && el.scrollHeight > el.clientHeight + 1) {
      el.scrollTop = el.scrollHeight;
      stick.noteHeight(el.scrollHeight);
    }
    const doc = document.documentElement;
    if (doc.scrollHeight > window.innerHeight + 1) {
      window.scrollTo(0, doc.scrollHeight);
      stick.noteHeight(doc.scrollHeight);
    }
  }

  useLayoutEffect(() => {
    if (!stick.stickRef.current) return;
    pinBottom();
    requestAnimationFrame(pinBottom);
  }, [lastId, lastBody, rows.length]);

  useEffect(() => {
    stick.resetStick();
    pinBottom();
    requestAnimationFrame(pinBottom);
  }, [threadKey]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (stick.stickRef.current) pinBottom();
    });
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [threadKey, lastId, lastBody, rows.length]);

  useEffect(() => {
    function onWinScroll() {
      const el = listRef.current;
      if (el && el.scrollHeight > el.clientHeight + 1) return;
      stick.onScrollMetrics(window.scrollY, document.documentElement.scrollHeight, window.innerHeight);
    }
    window.addEventListener("scroll", onWinScroll, { passive: true });
    return () => window.removeEventListener("scroll", onWinScroll);
  }, []);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    if (el.scrollHeight > el.clientHeight + 1) {
      stick.onScrollMetrics(el.scrollTop, el.scrollHeight, el.clientHeight);
    }
    if (el.scrollTop < 40 && windowed.hasOlder) {
      const prevHeight = el.scrollHeight;
      const prevTop = el.scrollTop;
      windowed.expandOlder();
      requestAnimationFrame(() => {
        const node = listRef.current;
        if (!node) return;
        node.scrollTop = node.scrollHeight - prevHeight + prevTop;
      });
    }
  }

  function sendAndStick() {
    stick.forceStick();
    void ai.send().then(() => {
      requestAnimationFrame(pinBottom);
    });
  }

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
          <LanguageSelect className="on-dark" />
          <button type="button" className="linkish" onClick={props.onLogout}>
            {t("退出")}
          </button>
        </div>
      </header>

      <div className="guest-ai-stage">
        <div className="guest-ai-messages" ref={listRef} onScroll={onScroll}>
          {windowed.hasOlder ? <p className="chat-stamp muted">{t("上滑查看更早消息")}</p> : null}
          {rows.map((row) =>
            row.kind === "stamp" ? (
              <div key={row.id} className="chat-stamp">
                {row.label}
              </div>
            ) : (
              <div key={row.id} className={`guest-ai-row ${row.item.role === "guest" ? "mine" : ""}`}>
                {row.item.role === "ai" ? (
                  <Avatar
                    className="guest-ai-avatar mini"
                    url={art.iconUrl}
                    text={ai.avatarLetter}
                    gray={ai.stayClosed}
                  />
                ) : null}
                <div className={`guest-ai-bubble ${row.item.role}`}>{row.item.body}</div>
              </div>
            ),
          )}
          {ai.error ? <p className="error">{ai.error}</p> : null}
        </div>
        <aside
          className={`guest-ai-figure ${ai.speaking ? "speaking" : ""} ${ai.voiceInputOn ? "listening" : ""}`}
          aria-hidden="true"
        >
          {figureUrl ? (
            <div className="guest-ai-portrait">
              <img
                src={figureUrl}
                alt=""
                draggable={false}
                decoding="async"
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
            sendAndStick();
          }}
        >
          <textarea
            value={ai.text}
            onChange={(event) => ai.setText(event.target.value)}
            onKeyDown={(event) => {
              if (!isChatComposerSendKey(event)) return;
              event.preventDefault();
              if (ai.sendDisabled) return;
              sendAndStick();
            }}
            rows={2}
            enterKeyHint="send"
            placeholder={ai.placeholder}
          />
          <div className="guest-ai-composer-actions">
            <button
              type="button"
              className={`icon-btn${ai.voiceEnabled ? " active" : ""}`}
              aria-pressed={ai.voiceEnabled}
              aria-label={ai.voiceToggleLabel}
              title={ai.voiceToggleLabel}
              onClick={ai.toggleVoiceEnabled}
            >
              <SpeakerIcon muted={!ai.voiceEnabled} />
            </button>
            {ai.voiceSupported ? (
              <span className={`mic-idle-wrap${ai.showMicIdleHint ? " idle" : ""}`}>
                {ai.showMicIdleHint ? (
                  <span className="mic-click-hint" role="status">
                    {ai.micIdleHintText}
                  </span>
                ) : null}
                <span className="mic-idle-btn">
                  {ai.showMicIdleHint ? <span className="mic-idle-ripple" aria-hidden="true" /> : null}
                  {ai.showMicIdleHint ? <span className="mic-idle-ripple delay" aria-hidden="true" /> : null}
                  <button
                    type="button"
                    className={`icon-btn mic${ai.emphasizeMic ? " mic-hero" : ""}${ai.voiceInputOn ? " mic-on" : ""}${
                      !ai.asrReady && !ai.voiceInputOn ? " connecting" : ""
                    }`}
                    aria-pressed={ai.voiceInputOn}
                    aria-label={ai.micButtonLabel}
                    title={ai.micButtonLabel}
                    disabled={ai.micDisabled}
                    onClick={() => void ai.toggleVoiceInput()}
                  >
                    <MicIcon off={ai.emphasizeMic ? false : !ai.voiceInputOn} size={ai.emphasizeMic ? 32 : 22} />
                  </button>
                </span>
              </span>
            ) : null}
            <button
              type="submit"
              className="icon-btn send"
              aria-label={ai.sendLabel}
              title={ai.sendLabel}
              disabled={ai.sendDisabled}
            >
              <SendIcon />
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
