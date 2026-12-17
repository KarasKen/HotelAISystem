import type { ChatWorkspace } from "@hotel/client-core";
import { Avatar } from "../Avatar";

export function ChatPane({ ws }: { ws: ChatWorkspace }) {
  const header = ws.chatHeader;
  const stay = ws.stayCommands;
  if (!ws.chat || !header) return null;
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
      <div className="wx-messages">
        {ws.messages.map((message) => (
          <div key={message.id} className={`wx-bubble-row ${message.mine ? "mine" : ""}`}>
            <Avatar
              className={`wx-avatar ${message.mine ? "owner" : "person"}`}
              url={ws.avatarUrlOf(message.avatarId)}
              text={message.avatarText}
            />
            <div className={`wx-bubble ${message.isTaskCard ? "task" : ""}`}>
              {!message.mine ? <em>{message.senderName}</em> : null}
              <span>{message.body}</span>
            </div>
          </div>
        ))}
        {ws.messages.length === 0 ? <p className="muted">还没有消息。可以在这里沟通任务。</p> : null}
      </div>
      {header.canSend ? (
        <form
          className="wx-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void ws.submitDraft();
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
