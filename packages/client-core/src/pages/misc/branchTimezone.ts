import { useCallback, useEffect, useState } from "react";
import type { ApiQuery } from "@hotel/api-client";
import { errorMessage, useApi } from "../../client";
import { t } from "../../i18n";
import type { Session } from "../../session";
import {
  CUSTOM_TIMEZONE_OPTION,
  DEFAULT_BRANCH_TIMEZONE,
  isKnownBranchTimeZone,
  isValidTimeZone,
} from "../../timezone";
import { branchTimezoneSelectOptions } from "../../timezoneLabels";

export type BranchTimezonePageState = {
  title: string;
  description: string;
  notes: string[];
  needBranch: boolean;
  canEdit: boolean;
  timezone: string;
  selectValue: string;
  customTimezone: string;
  options: Array<{ id: string; label: string }>;
  setSelectValue: (value: string) => void;
  setCustomTimezone: (value: string) => void;
  showCustom: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  savedHint: string | null;
  save: () => Promise<void>;
  reload: () => void;
};

type TimezoneResponse = {
  need_branch?: boolean;
  can_edit?: boolean;
  timezone?: string;
  branch_name?: string | null;
};

function timezoneBranchId(session: Session, activeRegion: string): string | undefined {
  if (session.role === "branch_admin") return session.branchId ?? undefined;
  if (activeRegion !== "all") return activeRegion;
  return undefined;
}

export function canSetBranchTimezone(role: string): boolean {
  return role === "hotel_owner" || role === "hotel_vp" || role === "branch_admin";
}

/** 分店当地时区。老板/副总须先进入分店才能改。 */
export function useBranchTimezonePage(session: Session, activeRegion = "all"): BranchTimezonePageState {
  const api = useApi();
  const [data, setData] = useState<TimezoneResponse | null>(null);
  const [timezone, setTimezone] = useState(DEFAULT_BRANCH_TIMEZONE);
  const [selectValue, setSelectValue] = useState(DEFAULT_BRANCH_TIMEZONE);
  const [customTimezone, setCustomTimezone] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const scopeQuery: ApiQuery = {
    hotel_id: session.hotelId ?? undefined,
    branch_id: timezoneBranchId(session, activeRegion),
  };
  const scopeKey = JSON.stringify(scopeQuery);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<TimezoneResponse>("/v1/hotel/timezone", { query: scopeQuery });
      setData(res);
      const next = res.timezone?.trim() || DEFAULT_BRANCH_TIMEZONE;
      setTimezone(next);
      setSelectValue(isKnownBranchTimeZone(next) ? next : CUSTOM_TIMEZONE_OPTION);
      setCustomTimezone(isKnownBranchTimeZone(next) ? "" : next);
      setError(null);
    } catch (err: unknown) {
      setError(errorMessage(err, t("分店时区加载失败")));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, scopeKey, tick]);

  useEffect(() => {
    setSavedHint(null);
    void load();
  }, [load]);

  const needBranch =
    session.role === "branch_admin" ? false : Boolean(data?.need_branch) || activeRegion === "all";
  const canEdit = canSetBranchTimezone(session.role) && !needBranch && data?.can_edit !== false;
  const showCustom = selectValue === CUSTOM_TIMEZONE_OPTION;
  const options = branchTimezoneSelectOptions();

  const save = async () => {
    if (!canEdit) return;
    const next = (showCustom ? customTimezone : selectValue).trim();
    if (!next || !isValidTimeZone(next)) {
      setError(t("请填写有效的 IANA 时区，例如 Asia/Tokyo"));
      return;
    }
    setBusy(true);
    setSavedHint(null);
    try {
      const res = await api<TimezoneResponse>("/v1/hotel/timezone", {
        method: "PUT",
        query: scopeQuery,
        body: { timezone: next },
      });
      setData(res);
      const saved = res.timezone?.trim() || next;
      setTimezone(saved);
      setSelectValue(isKnownBranchTimeZone(saved) ? saved : CUSTOM_TIMEZONE_OPTION);
      setCustomTimezone(isKnownBranchTimeZone(saved) ? "" : saved);
      setError(null);
      setSavedHint(t("已保存分店时区"));
    } catch (err: unknown) {
      setError(errorMessage(err, t("保存失败")));
    } finally {
      setBusy(false);
    }
  };

  const notes = [
    data?.branch_name ? t("范围：{scope}", { scope: data.branch_name }) : "",
    t("这是本分店的统一设置。AI 报时、每日 Token 重置和营业时段都按这个时区计算。"),
    needBranch ? t("请先在左上角进入分店，再修改这项设置。") : "",
    t("聊天记录仍按您当前设备的本地时间显示。"),
  ].filter(Boolean);

  return {
    title: t("分店时区"),
    description: t("设置本分店所在时区。老分店默认中国北京时间，改过后立即按新时区计算。"),
    notes,
    needBranch,
    canEdit,
    timezone,
    selectValue,
    customTimezone,
    options,
    setSelectValue: (value) => {
      setSavedHint(null);
      setSelectValue(value);
      if (value === CUSTOM_TIMEZONE_OPTION) {
        setCustomTimezone((prev) => prev || (isKnownBranchTimeZone(timezone) ? "" : timezone));
        return;
      }
      setTimezone(value);
      setCustomTimezone("");
    },
    setCustomTimezone: (value) => {
      setCustomTimezone(value);
      setTimezone(value);
      setSavedHint(null);
    },
    showCustom,
    loading,
    busy,
    error,
    savedHint,
    save,
    reload: () => setTick((n) => n + 1),
  };
}
