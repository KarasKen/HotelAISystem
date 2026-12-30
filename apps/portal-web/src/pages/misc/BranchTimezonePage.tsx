import { t, useBranchTimezonePage, type Session } from "@hotel/client-core";

export function BranchTimezonePage(props: { session: Session; activeRegion?: string | undefined }) {
  const tz = useBranchTimezonePage(props.session, props.activeRegion);
  return (
    <section className="panel token-usage">
      <h2>{tz.title}</h2>
      <p className="muted">{tz.description}</p>
      {tz.notes.map((note) => (
        <p key={note} className="muted">
          {note}
        </p>
      ))}
      {tz.error ? <p className="error">{tz.error}</p> : null}
      {tz.loading ? <p className="muted">{t("加载中…")}</p> : null}
      <label>
        {t("分店时区")}
        <select
          value={tz.selectValue}
          disabled={!tz.canEdit || tz.loading}
          onChange={(event) => tz.setSelectValue(event.target.value)}
        >
          {tz.options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      {tz.showCustom ? (
        <label>
          {t("IANA 时区")}
          <input
            value={tz.customTimezone}
            disabled={!tz.canEdit || tz.loading}
            placeholder="Asia/Tokyo"
            onChange={(event) => tz.setCustomTimezone(event.target.value)}
          />
        </label>
      ) : null}
      {tz.savedHint ? <p className="muted">{tz.savedHint}</p> : null}
      <button type="button" className="primary" disabled={!tz.canEdit || tz.busy || tz.loading} onClick={() => void tz.save()}>
        {tz.busy ? t("保存中…") : t("保存")}
      </button>
    </section>
  );
}
