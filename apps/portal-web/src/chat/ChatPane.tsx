import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChatVoiceRecorder,
  CHAT_VOICE_MAX_MS,
  buildChatTimelineRows,
  errorMessage,
  formatVoiceDurationLabel,
  isChatComposerSendKey,
  t,
  useChatMessageWindow,
  useChatStickState,
  useChatVoicePlayback,
  type ChatWorkspace,
} from "@hotel/client-core";
import { Avatar } from "../Avatar";

export function ChatPane({ ws }: { ws: ChatWorkspace }) {
  const header = ws.chatHeader;
  const stay = ws.stayCommands;
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useChatStickState();
  const recorderRef = useRef<ChatVoiceRecorder | null>(null);
  const armingRef = useRef(false);
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const voice = useChatVoicePlayback({ onError: ws.setError });
  const threadKey = ws.chat?.conversation_id ?? "none";
  const windowed = useChatMessageWindow(ws.messages.length, threadKey);
  const rows = useMemo(
    () => buildChatTimelineRows(ws.messages, windowed.visibleStart),
    [ws.messages, windowed.visibleStart],
  );
  const lastId = ws.messages[ws.messages.length - 1]?.id ?? "";
  const lastBody = ws.messages[ws.messages.length - 1]?.body ?? "";

  function pinBottom() {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stick.noteHeight(el.scrollHeight);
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
    if (!recording) return;
    const timer = setInterval(() => {
      setRecordMs(recorderRef.current?.elapsedMs ?? 0);
    }, 200);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  if (!ws.chat || !header) return null;

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stick.onScrollMetrics(el.scrollTop, el.scrollHeight, el.clientHeight);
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

  function stickBottom() {
    stick.forceStick();
    requestAnimationFrame(pinBottom);
  }

  async function beginRecord() {
    if (!ws.canRecordVoice || recording || ws.busy || armingRef.current) return;
    armingRef.current = true;
    try {
      const recorder = new ChatVoiceRecorder();
      recorderRef.current = recorder;
      await recorder.start();
      if (recorderRef.current !== recorder) {
        recorder.cancel();
        return;
      }
      setRecording(true);
      setRecordMs(0);
    } catch (err) {
      recorderRef.current = null;
      setRecording(false);
      ws.setError(errorMessage(err, t("无法开始录音")));
    } finally {
      armingRef.current = false;
    }
  }

  async function endRecord(send: boolean) {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    setRecording(false);
    setRecordMs(0);
    if (!send) {
      recorder.cancel();
      return;
    }
    const capture = await recorder.stop();
    if (!capture) return;
    stickBottom();
    await ws.sendVoice({
      mime: capture.mime,
      dataBase64: capture.dataBase64,
      durationMs: capture.durationMs,
    });
    stickBottom();
  }

  return (
    <div className="wx-chat">
      <header className="wx-chat-head">
        <button type="button" className="wx-back" onClick={ws.closeChat}>
          {t("返回")}
        </button>
        <div>
          <strong>{header.title}</strong>
          <div className="muted">{header.subtitle}</div>
        </div>
      </header>
      {stay ? (
        <div className="wx-stay-commands">
          <div className="wx-stay-status">
            <span className="muted">{t("客房指令")}</span>
            <strong className={stay.stayOpen ? "open" : "closed"}>{stay.statusText}</strong>
          </div>
          <div className="wx-stay-actions">
            <button
              type="button"
              className={stay.stayOpen ? undefined : "primary"}
              disabled={stay.busy}
              onClick={() => void ws.openStay()}
            >
              {stay.openLabel}
            </button>
            <button type="button" className="danger" disabled={stay.busy} onClick={() => void ws.checkoutStay()}>
              {stay.checkoutLabel}
            </button>
            {stay.checkoutArmed ? (
              <button type="button" disabled={stay.busy} onClick={ws.cancelCheckout}>
                {t("取消")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="wx-messages" ref={listRef} onScroll={onScroll}>
        {windowed.hasOlder ? <p className="wx-chat-stamp muted">{t("上滑查看更早消息")}</p> : null}
        {rows.map((row) =>
          row.kind === "stamp" ? (
            <div key={row.id} className="wx-chat-stamp">
              {row.label}
            </div>
          ) : (
            <div key={row.id} className={`wx-bubble-row ${row.item.mine ? "mine" : ""}`}>
              <Avatar
                className={`wx-avatar ${row.item.mine ? "owner" : "person"}`}
                url={ws.avatarUrlOf(row.item.avatarId)}
                text={row.item.avatarText}
              />
              <div className="wx-msg-stack">
                {row.item.isVoice && row.item.mediaId ? (
                  <button
                    type="button"
                    className={`wx-bubble voice ${voice.playingId === row.item.mediaId ? "playing" : ""}`}
                    style={{
                      minWidth: `${Math.min(220, 72 + Math.round((row.item.voiceDurationMs / 1000) * 4))}px`,
                    }}
                    onClick={() => void voice.toggle(row.item.mediaId!)}
                  >
                    <span className="wx-voice-icon">{voice.playingId === row.item.mediaId ? t("暂停") : t("播放")}</span>
                    <span>{row.item.voiceDurationLabel}</span>
                  </button>
                ) : (
                  <div className={`wx-bubble ${row.item.isTaskCard ? "task" : ""}`}>
                    {!row.item.mine ? <em>{row.item.senderName}</em> : null}
                    <span>{row.item.body}</span>
                    {row.item.translatedText && row.item.translatedText !== row.item.body ? (
                      <span className="wx-msg-translation">{row.item.translatedText}</span>
                    ) : null}
                  </div>
                )}
                {row.item.canTranslate ? (
                  <button
                    type="button"
                    className="wx-msg-assist"
                    disabled={row.item.translating}
                    onClick={() => void ws.translateMessage(row.item.id)}
                  >
                    {row.item.translateLabel}
                  </button>
                ) : null}
                {row.item.canTranscribe && row.item.mediaId ? (
                  <button
                    type="button"
                    className="wx-msg-assist"
                    disabled={row.item.transcribing}
                    onClick={() => void ws.transcribeVoice(row.item.id, row.item.mediaId!)}
                  >
                    {row.item.transcribeLabel}
                  </button>
                ) : null}
                {row.item.transcriptText ? <div className="wx-msg-transcript">{row.item.transcriptText}</div> : null}
              </div>
            </div>
          ),
        )}
        {ws.messages.length === 0 ? <p className="muted">{t("还没有消息。可以在这里沟通任务。")}</p> : null}
      </div>
      {header.canSend ? (
        <form
          className="wx-composer"
          onSubmit={(event) => {
            event.preventDefault();
            stickBottom();
            void ws.submitDraft().then(() => stickBottom());
          }}
        >
          <textarea
            value={ws.draft}
            onChange={(event) => ws.setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (!isChatComposerSendKey(event)) return;
              event.preventDefault();
              if (!ws.canSubmitDraft || recording) return;
              stickBottom();
              void ws.submitDraft().then(() => stickBottom());
            }}
            rows={3}
            enterKeyHint="send"
            placeholder={
              recording
                ? t("正在录音 {duration} / 60″", { duration: formatVoiceDurationLabel(recordMs) })
                : t("输入消息，沟通工作或任务")
            }
            disabled={recording}
          />
          <div className="wx-composer-actions">
            {ws.canRecordVoice ? (
              <button
                type="button"
                className={`ghost wx-voice-btn${recording ? " recording" : ""}`}
                disabled={ws.busy}
                onPointerDown={(event) => {
                  event.preventDefault();
                  void beginRecord();
                }}
                onPointerUp={() => void endRecord(true)}
                onPointerLeave={() => {
                  if (recording) void endRecord(true);
                }}
                onPointerCancel={() => void endRecord(false)}
                onContextMenu={(event) => event.preventDefault()}
              >
                {recording
                  ? t("松开发送 {duration}", {
                      duration: formatVoiceDurationLabel(Math.min(recordMs, CHAT_VOICE_MAX_MS)),
                    })
                  : t("按住说话")}
              </button>
            ) : null}
            <button type="submit" className="primary" disabled={!ws.canSubmitDraft || recording}>
              {t("发送")}
            </button>
          </div>
        </form>
      ) : (
        <p className="muted wx-readonly">{header.readonlyHint}</p>
      )}
    </div>
  );
}
