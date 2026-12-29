import { t, useFinancePage, type Session } from "@hotel/client-core";

export function FinancePage(props: { session: Session }) {
  const finance = useFinancePage(props.session);
  return (
    <section className="panel">
      <h2>{finance.title}</h2>
      {finance.loading ? <p>{t("加载中…")}</p> : null}
      {finance.error ? <p className="error">{finance.error}</p> : null}
      {finance.summary ? (
        <>
          <p>{t("积分：{points}", { points: finance.summary.pointsText })}</p>
          <p>{t("余额（分）：{cents}", { cents: finance.summary.moneyCentsText })}</p>
        </>
      ) : null}
    </section>
  );
}
