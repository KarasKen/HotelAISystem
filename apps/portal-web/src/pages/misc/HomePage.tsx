import { t, useHomePage, type Session } from "@hotel/client-core";

export function HomePage(props: { session: Session }) {
  const home = useHomePage(props.session);
  return (
    <section className="panel">
      <h2>{home.greeting}</h2>
      <p>{home.identityText}</p>
      {home.hotelPublicId ? (
        <p>
          {t("酒店 ID：")}
          <strong className="hotel-id">{home.hotelPublicId}</strong>
          <span className="muted"> {home.hotelIdHint}</span>
        </p>
      ) : null}
    </section>
  );
}
