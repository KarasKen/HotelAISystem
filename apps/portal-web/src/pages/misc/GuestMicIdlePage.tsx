import { t, useGuestMicIdlePage, type Session } from "@hotel/client-core";

export function GuestMicIdlePage(props: { session: Session; activeRegion?: string | undefined }) {
  const idle = useGuestMicIdlePage(props.session, props.activeRegion);
  return (
    <section className="panel token-usage">
      <h2>{idle.title}</h2>
      <p className="muted">{idle.description}</p>
      {idle.notes.map((note) => (
        <p key={note} className="muted">
          {note}
        </p>
      ))}
      {idle.error ? <p className="error">{idle.error}</p> : null}
      {idle.loading && !idle.seconds ? <p className="muted">{t("加载中…")}</p> : null}
      <label>
        {t("自动关麦秒数")}
        <input
          type="number"
          min={idle.minSeconds}
          max={idle.maxSeconds}
          step={1}
          value={idle.seconds}
          disabled={!idle.canEdit || idle.loading}
          onChange={(event) => idle.setSeconds(event.target.value)}
        />
      </label>
      {idle.savedHint ? <p className="muted">{idle.savedHint}</p> : null}
      <button type="button" className="primary" disabled={!idle.canEdit || idle.busy || idle.loading} onClick={() => void idle.save()}>
        {idle.busy ? t("保存中…") : t("保存")}
      </button>
    </section>
  );
}
