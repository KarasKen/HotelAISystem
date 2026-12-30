import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../../client";
import { useDraftState } from "../../drafts";
import { t } from "../../i18n";
import type { Session } from "../../session";
import type { OrgHotelProfileItem } from "./orgRules";
import { usePasswordFields } from "./usePasswordFields";
import {
  CUSTOM_TIMEZONE_OPTION,
  DEFAULT_BRANCH_TIMEZONE,
  isKnownBranchTimeZone,
  isValidTimeZone,
} from "../../timezone";
import { branchTimezoneSelectOptions } from "../../timezoneLabels";

export type UseOrgHotelSetupOptions = {
  /** 默认老板/副总全局模式启用；分店模式等场景传 false 不取数 */
  enabled?: boolean | undefined;
  onChanged?: (() => void) | undefined;
};

type HotelProfileResponse = {
  owner_display_name?: string;
  items: OrgHotelProfileItem[];
};

type BranchItem = {
  id: string;
  display_name: string;
  managed_by_account_id?: string | null;
  managed_by_display_name?: string | null;
};

type AccountItem = {
  id: string;
  display_name: string;
  role: string;
  login_name?: string | null;
};

/** 老板/副总「酒店账号设置」：老板可改资料与建副总；双方可建经理；老板可划定副总分店范围 */
export function useOrgHotelSetup(session: Session, options: UseOrgHotelSetupOptions = {}) {
  const api = useApi();
  const platform = usePlatform();
  const isOwner = session.role === "hotel_owner";
  const isVp = session.role === "hotel_vp";
  const enabled = options.enabled ?? (isOwner || isVp);
  const onChanged = options.onChanged;

  const [hotels, setHotels] = useState<OrgHotelProfileItem[]>([]);
  const [publicId, setPublicId] = useState("");
  const [copied, setCopied] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [hotelTitle, setHotelTitle] = useState("");

  const managerDraft = `org-manager-create:${session.accountId}`;
  const [branchHotelName, setBranchHotelName] = useDraftState(`${managerDraft}:branch`, "");
  const [branchTimezone, setBranchTimezone] = useDraftState(`${managerDraft}:timezone`, DEFAULT_BRANCH_TIMEZONE);
  const [branchTimezoneCustom, setBranchTimezoneCustom] = useDraftState(`${managerDraft}:timezone-custom`, "");
  const [managerName, setManagerName] = useDraftState(`${managerDraft}:name`, "");
  const [managerLogin, setManagerLogin] = useDraftState(`${managerDraft}:login`, "");
  const passwordFields = usePasswordFields(managerDraft);

  const vpDraft = `org-vp-create:${session.accountId}`;
  const [vpName, setVpName] = useDraftState(`${vpDraft}:name`, "");
  const [vpLogin, setVpLogin] = useDraftState(`${vpDraft}:login`, "");
  const vpPasswordFields = usePasswordFields(vpDraft);

  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [vps, setVps] = useState<AccountItem[]>([]);
  const [editingVpId, setEditingVpId] = useState<string | null>(null);
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (isOwner) {
      const profile = await api<HotelProfileResponse>("/v1/organization/hotel-profile");
      setHotels(profile.items);
      setOwnerName(profile.owner_display_name ?? "");
      const current =
        profile.items.find((item) => item.hotel_id === session.hotelId) ?? profile.items[0];
      if (current?.display_name) setHotelTitle(current.display_name);
      if (current?.public_hotel_id) setPublicId(current.public_hotel_id);
    }
    if (!session.hotelId) return;
    const branchRes = await api<{ items: BranchItem[] }>("/v1/organization/branches", {
      query: { hotel_id: session.hotelId },
    });
    setBranches(branchRes.items);
    if (isOwner) {
      const accounts = await api<{ items: AccountItem[] }>("/v1/organization/accounts", {
        query: { hotel_id: session.hotelId, role: "hotel_vp" },
      });
      setVps(accounts.items.filter((item) => item.role === "hotel_vp"));
    }
  }, [api, isOwner, session.hotelId]);

  useEffect(() => {
    if (!enabled) return;
    reload().catch((err: unknown) => setError(errorMessage(err, t("加载失败"))));
  }, [enabled, reload, session.accountId]);

  const saveProfile = useCallback(async () => {
    if (!isOwner) return;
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
      setMessage(t("账号设置已保存"));
      await reload();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, t("保存失败")));
    } finally {
      setBusy(false);
    }
  }, [api, reload, onChanged, session.hotelId, ownerName, hotelTitle, isOwner]);

  const createManager = useCallback(async () => {
    setError(null);
    setMessage(null);
    if (!branchHotelName.trim() || !managerName.trim() || !managerLogin.trim()) {
      setError(t("请填写分店酒店名称、酒店经理姓名和登录账号"));
      return;
    }
    const passwordError = passwordFields.validate();
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (!session.hotelId) {
      setError(t("缺少酒店归属，无法创建"));
      return;
    }
    const timezoneValue = (
      isKnownBranchTimeZone(branchTimezone) ? branchTimezone : branchTimezoneCustom
    ).trim();
    if (!timezoneValue || !isValidTimeZone(timezoneValue)) {
      setError(t("请填写有效的 IANA 时区，例如 Asia/Tokyo"));
      return;
    }
    setBusy(true);
    try {
      await api("/v1/organization/accounts", {
        method: "POST",
        body: {
          display_name: managerName.trim(),
          login_name: managerLogin.trim(),
          password: passwordFields.password,
          role: "branch_admin",
          hotel_id: session.hotelId,
          branch_display_name: branchHotelName.trim(),
          branch_timezone: timezoneValue,
        },
      });
      setBranchHotelName("");
      setBranchTimezone(DEFAULT_BRANCH_TIMEZONE);
      setBranchTimezoneCustom("");
      setManagerName("");
      setManagerLogin("");
      passwordFields.clear();
      setMessage(t("酒店经理账号已生成，并已建立其所代表的分店酒店"));
      await reload();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, t("创建失败")));
    } finally {
      setBusy(false);
    }
  }, [
    api,
    onChanged,
    reload,
    session.hotelId,
    branchHotelName,
    branchTimezone,
    branchTimezoneCustom,
    managerName,
    managerLogin,
    passwordFields,
    setBranchHotelName,
    setBranchTimezone,
    setBranchTimezoneCustom,
    setManagerName,
    setManagerLogin,
  ]);

  const createVp = useCallback(async () => {
    if (!isOwner) return;
    setError(null);
    setMessage(null);
    if (!vpName.trim() || !vpLogin.trim()) {
      setError(t("请填写副总姓名和登录账号"));
      return;
    }
    const passwordError = vpPasswordFields.validate();
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (!session.hotelId) {
      setError(t("缺少酒店归属，无法创建"));
      return;
    }
    setBusy(true);
    try {
      await api("/v1/organization/accounts", {
        method: "POST",
        body: {
          display_name: vpName.trim(),
          login_name: vpLogin.trim(),
          password: vpPasswordFields.password,
          role: "hotel_vp",
          hotel_id: session.hotelId,
        },
      });
      setVpName("");
      setVpLogin("");
      vpPasswordFields.clear();
      setMessage(t("副总账号已生成；可在下方为其划定管辖分店"));
      await reload();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, t("创建失败")));
    } finally {
      setBusy(false);
    }
  }, [
    api,
    isOwner,
    onChanged,
    reload,
    session.hotelId,
    vpName,
    vpLogin,
    vpPasswordFields,
    setVpName,
    setVpLogin,
  ]);

  const beginEditVpScope = useCallback(
    (vpId: string) => {
      setEditingVpId(vpId);
      setSelectedBranchIds(
        branches.filter((b) => b.managed_by_account_id === vpId).map((b) => b.id),
      );
      setMessage(null);
      setError(null);
    },
    [branches],
  );

  const toggleBranch = useCallback((branchId: string) => {
    setSelectedBranchIds((prev) =>
      prev.includes(branchId) ? prev.filter((id) => id !== branchId) : [...prev, branchId],
    );
  }, []);

  const saveVpScope = useCallback(async () => {
    if (!editingVpId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api(`/v1/organization/accounts/${editingVpId}/managed-branches`, {
        method: "PUT",
        body: { branch_ids: selectedBranchIds },
      });
      setMessage(t("副总分店管辖范围已更新（对方权限即时生效）"));
      setEditingVpId(null);
      await reload();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, t("保存管辖范围失败")));
    } finally {
      setBusy(false);
    }
  }, [api, editingVpId, selectedBranchIds, reload, onChanged]);

  const copyHotelId = useCallback(async () => {
    if (!publicId) return;
    const ok = await platform.copyText(publicId.toUpperCase());
    if (ok) setCopied(true);
    else platform.ui.alert(t("复制失败"), t("请手动记录酒店 ID"));
  }, [platform, publicId]);

  const current = hotels.find((item) => item.hotel_id === session.hotelId) ?? hotels[0];

  return {
    isOwner,
    isVp,
    title: isVp ? t("副总账号设置") : t("酒店账号设置"),
    description: isVp
      ? t("可生成酒店经理（同时建立分店，初始归您管辖）。查看与管理范围仅限老板划定的分店。")
      : current
        ? t(
            "{hotel}。酒店 ID 由系统分配，生成后不能修改。副总、酒店经理、服务员和 AI 账号登录时按规则使用。",
            { hotel: current.display_name },
          )
        : t("酒店 ID 由系统分配，生成后不能修改。副总、酒店经理、服务员和 AI 账号登录时按规则使用。"),
    managerIntro: isVp
      ? t("生成经理时会同时建立分店酒店，并自动划入您的管辖范围（除非老板之后移交给其他副总）。")
      : t("酒店经理代表一间具体的分店酒店。生成经理账号时会同时建立该分店酒店。"),
    vpIntro: t(
      "副总拥有接近老板的管理能力，但只能查看与管理其管辖分店。生成后请到「账号列表」点编辑，划定负责的分店与经理。",
    ),
    ownerName,
    setOwnerName,
    hotelTitle,
    setHotelTitle,
    hotelIdText: publicId ? publicId.toUpperCase() : isVp ? "—" : t("正在分配"),
    hasHotelId: Boolean(publicId),
    copied,
    copyHotelId,
    copyLabel: copied ? t("已复制") : t("复制酒店 ID"),
    saveProfile,
    branchHotelName,
    setBranchHotelName,
    branchTimezone,
    branchTimezoneSelect: isKnownBranchTimeZone(branchTimezone) ? branchTimezone : CUSTOM_TIMEZONE_OPTION,
    setBranchTimezoneSelect: (value: string) => {
      if (value === CUSTOM_TIMEZONE_OPTION) {
        setBranchTimezone(CUSTOM_TIMEZONE_OPTION);
        return;
      }
      setBranchTimezone(value);
      setBranchTimezoneCustom("");
    },
    branchTimezoneCustom,
    setBranchTimezoneCustom,
    showCustomBranchTimezone: !isKnownBranchTimeZone(branchTimezone),
    branchTimezoneOptions: branchTimezoneSelectOptions(),
    managerName,
    setManagerName,
    managerLogin,
    setManagerLogin,
    passwordFields,
    createManager,
    vpName,
    setVpName,
    vpLogin,
    setVpLogin,
    vpPasswordFields,
    createVp,
    vps,
    branches,
    editingVpId,
    selectedBranchIds,
    beginEditVpScope,
    toggleBranch,
    saveVpScope,
    cancelEditVpScope: () => setEditingVpId(null),
    busy,
    message,
    error,
  };
}

export type OrgHotelSetupState = ReturnType<typeof useOrgHotelSetup>;
