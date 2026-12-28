import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t } from "../../i18n";
import type { Session } from "../../session";
import { useMiscLoad } from "./useMiscLoad";

export type BillingPlanId = "subscription" | "payg" | "hybrid";

export type BillingStatus = {
  allowed: boolean;
  reason: string | null;
  whitelisted: boolean;
  plan: string | null;
  status: string | null;
  wallet_cents: string;
  included_tokens: number;
  used_tokens: number;
  remaining_tokens: number;
  payg_enabled: boolean;
  has_payment_method: boolean;
  period_start: string | null;
  period_end: string | null;
  last_charge_status: string | null;
  last_charge_error: string | null;
  methods: Array<{ id: string; provider: string; label: string; status: string }>;
  channels: Array<{ provider: string; ready: boolean }>;
};

export type BillingReceipt = {
  id: string;
  receipt_no: string;
  title: string;
  amount_cents: number;
  currency: string;
  email_to: string | null;
  issued_at: string;
};

export type BillingPageState = {
  title: string;
  loading: boolean;
  error: string | null;
  notice: string | null;
  status: BillingStatus | null;
  receipts: BillingReceipt[];
  plan: BillingPlanId;
  paygEnabled: boolean;
  topupYuan: string;
  busy: boolean;
  setPlan: (plan: BillingPlanId) => void;
  setPaygEnabled: (value: boolean) => void;
  setTopupYuan: (value: string) => void;
  reload: () => void;
  savePlan: () => Promise<void>;
  bindMock: (fail?: boolean) => Promise<void>;
  activate: () => Promise<void>;
  topup: () => Promise<void>;
};

function asPlan(value: string | null | undefined): BillingPlanId {
  if (value === "payg" || value === "hybrid" || value === "subscription") return value;
  return "subscription";
}

/** 酒店老板订阅 / 按量 / 综合付费 */
export function useBillingPage(session: Session): BillingPageState {
  const api = useApi();
  const { accessToken } = session;
  const loaded = useMiscLoad(
    async (client) => {
      const [status, receipts] = await Promise.all([
        client<BillingStatus>("/v1/billing/status"),
        client<{ items: BillingReceipt[] }>("/v1/billing/receipts"),
      ]);
      return { status, receipts: receipts.items ?? [] };
    },
    [accessToken],
  );
  const [plan, setPlan] = useState<BillingPlanId>("subscription");
  const [paygEnabled, setPaygEnabled] = useState(false);
  const [topupYuan, setTopupYuan] = useState("10");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [planTouched, setPlanTouched] = useState(false);

  const status = loaded.data?.status ?? null;
  useEffect(() => {
    if (!status || planTouched) return;
    setPlan(asPlan(status.plan));
    setPaygEnabled(status.payg_enabled);
  }, [status, planTouched]);

  const run = useCallback(
    async (work: () => Promise<void>, ok: string) => {
      setBusy(true);
      setActionError(null);
      setNotice(null);
      try {
        await work();
        loaded.reload();
        setNotice(ok);
      } catch (err) {
        setActionError(errorMessage(err, t("操作失败")));
      } finally {
        setBusy(false);
      }
    },
    [loaded],
  );

  return {
    title: t("订阅与付费"),
    loading: loaded.loading,
    error: actionError ?? loaded.error,
    notice,
    status,
    receipts: loaded.data?.receipts ?? [],
    plan: planTouched ? plan : asPlan(status?.plan),
    paygEnabled: planTouched ? paygEnabled : (status?.payg_enabled ?? paygEnabled),
    topupYuan,
    busy,
    setPlan: (next) => {
      setPlanTouched(true);
      setPlan(next);
      if (next !== "hybrid") setPaygEnabled(next === "payg");
    },
    setPaygEnabled: (value) => {
      setPlanTouched(true);
      setPaygEnabled(value);
    },
    setTopupYuan,
    reload: loaded.reload,
    savePlan: () =>
      run(async () => {
        await api("/v1/billing/plan", {
          method: "POST",
          body: { plan: planTouched ? plan : asPlan(status?.plan), payg_enabled: paygEnabled },
        });
      }, t("套餐已保存")),
    bindMock: (fail) =>
      run(async () => {
        await api("/v1/billing/payment-methods", {
          method: "POST",
          body: { provider: "mock", provider_token: fail ? "mock_fail" : "mock_ok" },
        });
      }, t("支付方式已绑定")),
    activate: () =>
      run(async () => {
        await api("/v1/billing/activate", { method: "POST", body: {} });
      }, t("平台服务已开通")),
    topup: () =>
      run(async () => {
        const yuan = Number(topupYuan);
        if (!Number.isFinite(yuan) || yuan <= 0) throw new Error(t("请填写有效的充值金额"));
        await api("/v1/billing/topup", {
          method: "POST",
          body: { amount_cents: Math.round(yuan * 100) },
        });
      }, t("充值成功")),
  };
}
