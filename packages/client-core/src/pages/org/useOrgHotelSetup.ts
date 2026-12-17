import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../../client";
import { useDraftState } from "../../drafts";
import type { Session } from "../../session";
import { ACCOUNT_PASSWORD_MIN_LENGTH, type OrgHotelProfileItem } from "./orgRules";

export type UseOrgHotelSetupOptions = {
  /** 默认按「酒店老板」启用；老板分店模式等场景传 false 不取数 */
  enabled?: boolean | undefined;
  onChanged?: (() => void) | undefined;
};

type HotelProfileResponse = {
  owner_display_name?: string;
  items: OrgHotelProfileItem[];
};

/** 老板「酒店账号设置」：老板姓名 / 酒店名称 / 酒店 ID 查看复制，以及生成酒店经理（同时建立分店酒店） */
export function useOrgHotelSetup(session: Session, options: UseOrgHotelSetupOptions = {}) {
  const api = useApi();
  const platform = usePlatform();
  const enabled = options.enabled ?? session.role === "hotel_owner";
  const onChanged = options.onChanged;

  const [hotels, setHotels] = useState<OrgHotelProfileItem[]>([]);
  const [publicId, setPublicId] = useState("");
  const [copied, setCopied] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [hotelTitle, setHotelTitle] = useState("");
  // 生成经理的表单：切页再回来保留未提交内容
  const draftKey = `org-manager-create:${session.accountId}`;
  const [branchHotelName, setBranchHotelName] = useDraftState(`${draftKey}:branch`, "");
  const [managerName, setManagerName] = useDraftState(`${draftKey}:name`, "");
  const [managerLogin, setManagerLogin] = useDraftState(`${draftKey}:login`, "");
  const [managerPassword, setManagerPassword] = useDraftState(`${draftKey}:password`, "");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const profile = await api<HotelProfileResponse>("/v1/organization/hotel-profile");
    setHotels(profile.items);
    setOwnerName(profile.owner_display_name ?? "");
    const current =
      profile.items.find((item) => item.hotel_id === session.hotelId) ?? profile.items[0];
    if (current?.display_name) setHotelTitle(current.display_name);
    if (current?.public_hotel_id) setPublicId(current.public_hotel_id);
  }, [api, session.hotelId]);

  useEffect(() => {
    if (!enabled) return;
    reload().catch((err: unknown) => setError(errorMessage(err, "加载失败")));
  }, [enabled, reload, session.accountId]);

  const saveProfile = useCallback(async () => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const body: {
        hotel_id: string | null;
        display_name?: string;
        hotel_display_name?: string;
      } = { hotel_id: session.hotelId };
      if (ownerName.trim()) body.display_name = ownerName.trim();
      if (hotelTitle.trim()) body.hotel_display_name = hotelTitle.trim();
      await api("/v1/organization/hotel-profile", { method: "PUT", body });
      setMessage("账号设置已保存");
      await reload();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, "保存失败"));
    } finally {
      setBusy(false);
    }
  }, [api, reload, onChanged, session.hotelId, ownerName, hotelTitle]);

  const createManager = useCallback(async () => {
    setError(null);
    setMessage(null);
    if (
      !branchHotelName.trim() ||
      !managerName.trim() ||
      !managerLogin.trim() ||
      managerPassword.length < ACCOUNT_PASSWORD_MIN_LENGTH
    ) {
      setError(
        `请填写分店酒店名称、酒店经理姓名、登录账号，以及至少 ${ACCOUNT_PASSWORD_MIN_LENGTH} 位初始密码`,
      );
      return;
    }
    setBusy(true);
    try {
      await api("/v1/organization/accounts", {
        method: "POST",
        body: {
          display_name: managerName.trim(),
          login_name: managerLogin.trim(),
          password: managerPassword,
          role: "branch_admin",
          hotel_id: session.hotelId,
          branch_display_name: branchHotelName.trim(),
        },
      });
      setBranchHotelName("");
      setManagerName("");
      setManagerLogin("");
      setManagerPassword("");
      setMessage("酒店经理账号已生成，并已建立其所代表的分店酒店");
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, "创建失败"));
    } finally {
      setBusy(false);
    }
  }, [api, onChanged, session.hotelId, branchHotelName, managerName, managerLogin, managerPassword]);

  const copyHotelId = useCallback(async () => {
    if (!publicId) return;
    const ok = await platform.copyText(publicId.toUpperCase());
    if (ok) setCopied(true);
    else platform.ui.alert("复制失败", "请手动记录酒店 ID");
  }, [platform, publicId]);

  const current = hotels.find((item) => item.hotel_id === session.hotelId) ?? hotels[0];

  return {
    title: "酒店账号设置",
    description: `${current ? `${current.display_name}。` : ""}酒店 ID 由系统分配，生成后不能修改。酒店经理、服务员和 AI 账号登录时使用。`,
    managerIntro: "酒店经理代表一间具体的分店酒店。生成经理账号时会同时建立该分店酒店。",
    ownerName,
    setOwnerName,
    hotelTitle,
    setHotelTitle,
    /** 大写展示用；未分配时为「正在分配」 */
    hotelIdText: publicId ? publicId.toUpperCase() : "正在分配",
    hasHotelId: Boolean(publicId),
    copied,
    copyHotelId,
    copyLabel: copied ? "已复制" : "复制酒店 ID",
    saveProfile,
    branchHotelName,
    setBranchHotelName,
    managerName,
    setManagerName,
    managerLogin,
    setManagerLogin,
    managerPassword,
    setManagerPassword,
    createManager,
    busy,
    message,
    error,
  };
}

export type OrgHotelSetupState = ReturnType<typeof useOrgHotelSetup>;
