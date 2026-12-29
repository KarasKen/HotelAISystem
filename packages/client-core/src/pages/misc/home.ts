import { useEffect, useState } from "react";
import { useApi } from "../../client";
import { t } from "../../i18n";
import { roleLabel } from "../../labels";
import type { Session } from "../../session";

export type HomePageState = {
  greeting: string;
  identityText: string;
  /** 老板才有：大写后的酒店 ID；其余角色为 null */
  hotelPublicId: string | null;
  hotelIdHint: string;
};

/** 工作台概览：问候 + 身份 + （老板）酒店 ID */
export function useHomePage(session: Session): HomePageState {
  const api = useApi();
  const [hotelPublicId, setHotelPublicId] = useState<string | null>(null);
  const { role, hotelId, accessToken } = session;

  useEffect(() => {
    if (role !== "hotel_owner") return;
    let cancelled = false;
    api<{ items: Array<{ hotel_id: string; public_hotel_id: string | null }> }>(
      "/v1/organization/hotel-profile",
    )
      .then((profile) => {
        if (cancelled) return;
        const current = profile.items.find((item) => item.hotel_id === hotelId) ?? profile.items[0];
        setHotelPublicId(current?.public_hotel_id ?? null);
      })
      .catch(() => {
        if (!cancelled) setHotelPublicId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, accessToken, hotelId, role]);

  return {
    greeting: t("你好，{name}", { name: session.displayName }),
    identityText: t("当前身份：{role}。消息、通讯录和任务按这个身份的可见范围展示。", { role: roleLabel(role) }),
    hotelPublicId: role === "hotel_owner" && hotelPublicId ? hotelPublicId.toUpperCase() : null,
    hotelIdHint: t("由系统分配，生成后不能修改。酒店经理、服务员和 AI 账号登录时使用。"),
  };
}
