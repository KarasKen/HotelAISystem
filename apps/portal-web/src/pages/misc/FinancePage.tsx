import { useFinancePage, type Session } from "@hotel/client-core";

export function FinancePage(props: { session: Session }) {
  const finance = useFinancePage(props.session);
  return (
    <section className="panel">
      <h2>{finance.title}</h2>
      {finance.loading ? <p>加载中…</p> : null}
      {finance.error ? <p className="error">{finance.error}</p> : null}
      {finance.summary ? (
        <>
          <p>积分：{finance.summary.pointsText}</p>
          <p>余额（分）：{finance.summary.moneyCentsText}</p>
        </>
      ) : null}
    </section>
  );
}
