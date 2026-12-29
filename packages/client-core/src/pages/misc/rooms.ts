import { t } from "../../i18n";
import { useMiscLoad } from "./useMiscLoad";
import type { Session } from "../../session";

type DeviceRow = { device_id: string; display_name?: string; online_status?: string };

export type RoomsDeviceItem = {
  id: string;
  /** 设备名 · 在线状态 */
  label: string;
};

export type RoomsPageState = {
  title: string;
  items: RoomsDeviceItem[];
  loading: boolean;
  error: string | null;
  emptyText: string | null;
  reload: () => void;
};

/** 房间与设备：酒店老板看全部分店设备，分店角色只看本分店 */
export function useRoomsPage(session: Session): RoomsPageState {
  const { hotelId, branchId, accessToken } = session;
  const { data, error, loading, reload } = useMiscLoad<DeviceRow[]>(
    async (api) => {
      if (!hotelId) throw new Error(t("当前账号没有酒店范围，无法列出设备。"));
      const branches = await api<{ items: Array<{ id: string; display_name: string }> }>(
        "/v1/organization/branches",
        { query: { hotel_id: hotelId } },
      );
      const target = branchId ? branches.items.filter((b) => b.id === branchId) : branches.items;
      const rows: DeviceRow[] = [];
      for (const branch of target) {
        const list = await api<DeviceRow[]>("/v1/devices", {
          query: { hotel_id: hotelId, branch_id: branch.id },
        });
        rows.push(...list);
      }
      return rows;
    },
    [accessToken, hotelId, branchId],
  );

  const items = (data ?? []).map((device) => ({
    id: device.device_id,
    label: `${device.display_name ?? device.device_id}${device.online_status ? ` · ${device.online_status}` : ""}`,
  }));

  return {
    title: t("房间与设备"),
    items,
    loading,
    error,
    emptyText: !loading && items.length === 0 && !error ? t("暂无设备记录。") : null,
    reload,
  };
}
