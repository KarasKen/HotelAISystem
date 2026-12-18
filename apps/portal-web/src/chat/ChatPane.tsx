import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  buildChatTimelineRows,
  useChatMessageWindow,
  type ChatWorkspace,
} from "@hotel/client-core";
import { Avatar } from "../Avatar";

export function ChatPane({ ws }: { ws: ChatWorkspace }) {
  const header = ws.chatHeader;
  const stay = ws.stayCommands;
  const listRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const threadKey = ws.chat?.conversation_id ?? "none";
  const windowed = useChatMessageWindow(ws.messages.length, threadKey);
  const rows = useMemo(
    () => buildChatTimelineRows(ws.messages, windowed.visibleStart),
    [ws.messages, windowed.visibleStart],
  );
  const lastId = ws.messages[ws.messages.length - 1]?.id ?? "";

  useLayoutEffect(() => {
    if (!stickRef.current) return;
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [lastId, rows.length]);

  useEffect(() => {
    stickRef.current = true;
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [threadKey]);

  if (!ws.chat || !header) return null;

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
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

  return (
    <div className="wx-chat">
      <header className="wx-chat-head">
        <button type="button" className="wx-back" onClick={ws.closeChat}>
          返回
        </button>
        <div>
          <strong>{header.title}</strong>
          <div className="muted">{header.subtitle}</div>
        </div>
      </header>
      {stay ? (
        <div className="wx-stay-commands">
          <div className="wx-stay-status">
            <span className="muted">客房指令</span>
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
                取消
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {ws.relatedTasks.length > 0 ? (
        <div className="wx-related">
          <strong>相关任务</strong>
          {ws.relatedTasks.map((item) => (
            <div key={item.id} className="wx-task-card">
              <span>{item.text}</span>
              {item.canSendCard ? (
                <button type="button" onClick={() => void ws.sendTaskCard(item.task)}>
                  发到会话
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="wx-messages" ref={listRef} onScroll={onScroll}>
        {windowed.hasOlder ? <p className="wx-chat-stamp muted">上滑查看更早消息</p> : null}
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
              <div className={`wx-bubble ${row.item.isTaskCard ? "task" : ""}`}>
                {!row.item.mine ? <em>{row.item.senderName}</em> : null}
                <span>{row.item.body}</span>
              </div>
            </div>
          ),
        )}
        {ws.messages.length === 0 ? <p className="muted">还没有消息。可以在这里沟通任务。</p> : null}
        <div ref={bottomRef} />
      </div>
      {header.canSend ? (
        <form
          className="wx-composer"
          onSubmit={(event) => {
            event.preventDefault();
            stickRef.current = true;
            void ws.submitDraft().then(() => {
              requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ block: "end" }));
            });
          }}
        >
          <textarea
            value={ws.draft}
            onChange={(event) => ws.setDraft(event.target.value)}
            rows={3}
            placeholder="输入消息，沟通工作或任务"
          />
          <button type="submit" className="primary" disabled={!ws.canSubmitDraft}>
            发送
          </button>
        </form>
      ) : (
        <p className="muted wx-readonly">{header.readonlyHint}</p>
      )}
    </div>
  );
}
