import { t, useBillingPage, type Session } from "@hotel/client-core";

export function BillingPage(props: { session: Session }) {
  const billing = useBillingPage(props.session);
  const status = billing.status;
  return (
    <section className="panel">
      <h2>{billing.title}</h2>
      <p className="muted">{t("没有免费试用。可选订阅制、按量收费，或综合（先用订阅流量，用完后可再选按量）。")}</p>
      {billing.loading ? <p>{t("加载中…")}</p> : null}
      {billing.error ? <p className="error">{billing.error}</p> : null}
      {billing.notice ? <p className="muted">{billing.notice}</p> : null}
      {status ? (
        <>
          <p>
            {t("当前状态：{status}", { status: status.whitelisted ? t("测试白名单") : (status.status ?? t("未开通")) })}
            {status.reason ? ` · ${status.reason}` : ""}
          </p>
          <p>{t("钱包余额（分）：{cents}", { cents: status.wallet_cents })}</p>
          <p>
            {t("本月流量：已用 {used} / 含 {included}", {
              used: String(status.used_tokens),
              included: String(status.included_tokens),
            })}
          </p>
          <label>
            {t("套餐")}
            <select
              value={billing.plan}
              onChange={(e) => billing.setPlan(e.target.value as "subscription" | "payg" | "hybrid")}
            >
              <option value="subscription">{t("订阅制")}</option>
              <option value="payg">{t("按量收费")}</option>
              <option value="hybrid">{t("综合")}</option>
            </select>
          </label>
          {billing.plan === "hybrid" ? (
            <label>
              <input
                type="checkbox"
                checked={billing.paygEnabled}
                onChange={(e) => billing.setPaygEnabled(e.target.checked)}
              />{" "}
              {t("订阅流量用完后改为按量收费")}
            </label>
          ) : null}
          <div className="row">
            <button type="button" disabled={billing.busy} onClick={() => void billing.savePlan()}>
              {t("保存套餐")}
            </button>
            <button type="button" className="secondary" disabled={billing.busy} onClick={() => void billing.bindMock()}>
              {t("绑定模拟支付")}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={billing.busy}
              onClick={() => void billing.bindMock(true)}
            >
              {t("绑定会失败的模拟卡")}
            </button>
            <button type="button" disabled={billing.busy} onClick={() => void billing.activate()}>
              {t("开通服务")}
            </button>
          </div>
          <label>
            {t("充值金额（元）")}
            <input value={billing.topupYuan} onChange={(e) => billing.setTopupYuan(e.target.value)} />
          </label>
          <button type="button" disabled={billing.busy} onClick={() => void billing.topup()}>
            {t("充值")}
          </button>
          <p className="muted">
            {status.has_payment_method ? t("已绑定支付方式") : t("尚未绑定支付方式")}
            {status.methods[0] ? ` · ${status.methods[0].label}` : ""}
          </p>
          {status.last_charge_error ? <p className="error">{status.last_charge_error}</p> : null}
          <h3>{t("电子收据")}</h3>
          {billing.receipts.length === 0 ? <p className="muted">{t("暂无收据")}</p> : null}
          {billing.receipts.map((row) => (
            <p key={row.id}>
              {row.receipt_no} · {row.title} · {row.amount_cents} {row.currency}
            </p>
          ))}
        </>
      ) : null}
    </section>
  );
}
