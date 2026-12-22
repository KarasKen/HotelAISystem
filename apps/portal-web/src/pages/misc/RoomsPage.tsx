import { t, useRoomsPage, type Session } from "@hotel/client-core";

export function RoomsPage(props: { session: Session }) {
  const rooms = useRoomsPage(props.session);
  return (
    <section className="panel">
      <h2>{rooms.title}</h2>
      {rooms.loading ? <p>{t("加载中…")}</p> : null}
      {rooms.error ? <p className="error">{rooms.error}</p> : null}
      <ul className="list">
        {rooms.items.map((item) => (
          <li key={item.id}>{item.label}</li>
        ))}
      </ul>
      {rooms.emptyText ? <p className="muted">{rooms.emptyText}</p> : null}
    </section>
  );
}
