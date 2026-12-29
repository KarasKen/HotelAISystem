import { t, useAuditPage, type Session } from "@hotel/client-core";

export function AuditPage(props: { session: Session }) {
  const audit = useAuditPage(props.session);
  return (
    <section className="panel">
      <h2>{audit.title}</h2>
      {audit.loading ? <p>{t("加载中…")}</p> : null}
      {audit.error ? <p className="error">{audit.error}</p> : null}
      <ul className="list">
        {audit.items.map((item) => (
          <li key={item.id}>
            {item.action}
            {item.timeText ? <span className="muted"> · {item.timeText}</span> : null}
          </li>
        ))}
      </ul>
      {audit.emptyText ? <p className="muted">{audit.emptyText}</p> : null}
    </section>
  );
}
