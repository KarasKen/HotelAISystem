import { t } from "../../i18n";
import { useMiscLoad } from "./useMiscLoad";
import type { Session } from "../../session";

export type FinancePageState = {
  title: string;
  loading: boolean;
  error: string | null;
  /** 加载成功后才有 */
  summary: { pointsText: string; moneyCentsText: string } | null;
  reload: () => void;
};

/** 酒店积分与余额 */
export function useFinancePage(session: Session): FinancePageState {
  const { hotelId, accessToken } = session;
  const { data, error, loading, reload } = useMiscLoad(
    (api) =>
      api<{ points_balance?: number; money_balance_cents?: string | number }>(
        "/v1/hotel/finance/summary",
        { query: { hotel_id: hotelId } },
      ),
    [accessToken, hotelId],
  );
  return {
    title: t("积分与余额"),
    loading,
    error,
    summary: data
      ? {
          pointsText: String(data.points_balance ?? "-"),
          moneyCentsText: String(data.money_balance_cents ?? "-"),
        }
      : null,
    reload,
  };
}
