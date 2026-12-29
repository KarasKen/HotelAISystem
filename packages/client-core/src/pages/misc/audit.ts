import { useMiscLoad } from "./useMiscLoad";
import { t } from "../../i18n";
import { formatDateTime } from "../../labels";
import type { Session } from "../../session";

type AuditRow = { id: string; action: string; created_at?: string };

export type AuditItem = {
  id: string;
  action: string;
  /** 无时间时为空串 */
  timeText: string;
};

export type AuditPageState = {
  title: string;
  items: AuditItem[];
  loading: boolean;
  error: string | null;
  emptyText: string | null;
  reload: () => void;
};

/** 审计日志（只读） */
export function useAuditPage(session: Session): AuditPageState {
  const { hotelId, accessToken } = session;
  const { data, error, loading, reload } = useMiscLoad(
    (api) =>
      api<{ items?: AuditRow[] } | AuditRow[]>("/v1/audit-logs", {
        query: { hotel_id: hotelId },
      }),
    [accessToken, hotelId],
  );
  const rows: AuditRow[] = Array.isArray(data) ? data : (data?.items ?? []);
  const items = rows.map((row) => ({
    id: row.id,
    action: row.action,
    timeText: formatDateTime(row.created_at),
  }));
  return {
    title: t("审计"),
    items,
    loading,
    error,
    emptyText: !loading && !error && items.length === 0 ? t("暂无审计记录") : null,
    reload,
  };
}
