import { t, useChatListPage, type Session } from "@hotel/client-core";

/** 联系人 / 会话列表（非微信式工作台） */
export function ChatPage(props: { session: Session }) {
  const chat = useChatListPage(props.session);
  return (
    <section className="panel">
      <h2>{chat.title}</h2>
      <p className="muted">{chat.hint}</p>
      {chat.errors.map((message) => (
        <p key={message} className="error">
          {message}
        </p>
      ))}
      <h3>{t("联系人")}</h3>
      <ul className="list">
        {chat.contacts.map((c) => (
          <li key={c.id}>{c.text}</li>
        ))}
      </ul>
      {chat.contactsEmptyText ? <p className="muted">{chat.contactsEmptyText}</p> : null}
      <h3>{t("会话")}</h3>
      <ul className="list">
        {chat.conversations.map((c) => (
          <li key={c.id}>{c.text}</li>
        ))}
      </ul>
      {chat.conversationsEmptyText ? <p className="muted">{chat.conversationsEmptyText}</p> : null}
    </section>
  );
}
