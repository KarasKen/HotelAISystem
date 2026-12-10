import { useEffect, useState } from "react";
import { ApiClientError } from "@hotel/api-client";
import { api } from "../../lib/client";

export function FinanceSummary(props: { hotelId: string; enabled: boolean }) {
  const [state, setState] = useState<"loading" | "ok" | "denied" | "error">("loading");
  const [data, setData] = useState<{ points_balance?: number; money_balance_cents?: string } | null>(null);

  useEffect(() => {
    if (!props.enabled) {
      setState("denied");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = (await api.financeSummary(props.hotelId)) as {
          points_balance: number;
          money_balance_cents: string;
        };
        if (!cancelled) {
          setData(res);
          setState("ok");
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiClientError && (err.status === 403 || err.status === 401)) setState("denied");
          else setState("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.hotelId, props.enabled]);

  if (state === "loading") return <p>加载财务摘要…</p>;
  if (state === "denied") return <p>无权限查看积分/余额。</p>;
  if (state === "error") return <p>摘要失效，请稍后重试。</p>;
  return (
    <section>
      <h2>老板财务摘要</h2>
      <p>积分：{data?.points_balance}</p>
      <p>余额（分）：{data?.money_balance_cents}</p>
    </section>
  );
}
