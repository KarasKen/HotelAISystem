import { useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t } from "../../i18n";
import { roleLabel } from "../../labels";
import type { Session } from "../../session";
import type { OrgHotelAccountRow } from "./orgRules";

export type OrgHotelAccountRowView = {
  id: string;
  name: string;
  loginName: string;
  roleText: string;
  hotelText: string;
  publicHotelId: string;
  branchText: string;
  statusText: string;
};

/** 平台角色：全部酒店老板及其下属经理、服务员、AI 账号总览（只读） */
export function useOrgHotelAccounts(session: Session) {
  const api = useApi();
  const [items, setItems] = useState<OrgHotelAccountRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<{ items: OrgHotelAccountRow[] }>("/v1/organization/hotel-accounts")
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, t("加载失败")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, session.accountId]);

  const rows: OrgHotelAccountRowView[] = items.map((item) => ({
    id: item.id,
    name: item.display_name,
    loginName: item.login_name ?? "—",
    roleText: roleLabel(item.role),
    hotelText: item.hotel_display_name ?? item.owner_org_display_name ?? "—",
    publicHotelId: item.public_hotel_id ? item.public_hotel_id.toUpperCase() : "—",
    branchText: item.branch_display_name ?? "—",
    statusText: item.status,
  }));

  return {
    title: t("酒店账号"),
    description: t("全部酒店老板及其下属经理、服务员、AI 账号。"),
    emptyText: t("暂无酒店账号"),
    rows,
    loading,
    error,
  };
}
