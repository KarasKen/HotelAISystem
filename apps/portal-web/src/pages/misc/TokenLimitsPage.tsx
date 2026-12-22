import { t, useTokenLimitsPage, type Session, type TokenLimitCardState } from "@hotel/client-core";

export function TokenLimitsPage(props: { session: Session; activeRegion?: string | undefined }) {
  const limits = useTokenLimitsPage(props.session, props.activeRegion);
  return (
    <section className="panel token-usage">
      <h2>{limits.title}</h2>
      <p className="muted">{limits.description}</p>
      {limits.notes.map((note) => (
        <p key={note} className="muted">
          {note}
        </p>
      ))}
      {limits.error ? <p className="error">{limits.error}</p> : null}
      {limits.loading && limits.cards.length === 0 ? <p className="muted">{t("加载中…")}</p> : null}
      <div className={`token-limit-cards${limits.loading ? " is-loading" : ""}`}>
        {limits.cards.map((card) => (
          <LimitCard key={card.kind} card={card} />
        ))}
      </div>
    </section>
  );
}

function LimitCard({ card }: { card: TokenLimitCardState }) {
  return (
    <div className="token-limit-editor">
      <h3>{card.title}</h3>
      <ul className="token-limit-roles">
        <li>{card.ownerText}</li>
        <li>{card.vpText}</li>
        <li>{card.managerText}</li>
        <li>
          <strong>{card.effectiveText}</strong>
        </li>
      </ul>
      <div className="tabs">
        {card.options.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.active ? "active" : undefined}
            onClick={() => card.setUnlimited(item.id === "unlimited")}
          >
            {item.label}
          </button>
        ))}
      </div>
      {!card.unlimited ? (
        <label>
          {t("每日 Token 上限")}
          <input
            type="number"
            min={0}
            step={1}
            value={card.customValue}
            onChange={(event) => card.setCustomValue(event.target.value)}
          />
        </label>
      ) : null}
      {card.error ? <p className="error">{card.error}</p> : null}
      {card.savedHint ? <p className="muted">{card.savedHint}</p> : null}
      <button type="button" className="primary" disabled={card.busy} onClick={() => void card.save()}>
        {card.busy ? t("保存中…") : t("保存")}
      </button>
    </div>
  );
}
