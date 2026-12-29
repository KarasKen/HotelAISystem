import { useCallback, useEffect, useState } from "react";
import type { ApiQuery } from "@hotel/api-client";
import { errorMessage, useApi } from "../../client";
import { t } from "../../i18n";
import type { Session } from "../../session";

export type GuestMicIdlePageState = {
  title: string;
  description: string;
  notes: string[];
  needBranch: boolean;
  canEdit: boolean;
  seconds: string;
  setSeconds: (value: string) => void;
  minSeconds: number;
  maxSeconds: number;
  loading: boolean;
  busy: boolean;
  error: string | null;
  savedHint: string | null;
  save: () => Promise<void>;
  reload: () => void;
};

type IdleResponse = {
  need_branch?: boolean;
  can_edit?: boolean;
  idle_close_seconds?: number;
  min_seconds?: number;
  max_seconds?: number;
  branch_name?: string | null;
};

function idleBranchId(session: Session, activeRegion: string): string | undefined {
  if (session.role === "branch_admin") return session.branchId ?? undefined;
  if (activeRegion !== "all") return activeRegion;
  return undefined;
}

export function canSetGuestMicIdle(role: string): boolean {
  return role === "hotel_owner" || role === "hotel_vp" || role === "branch_admin";
}

/** 分店统一的客房 AI 无有效语音自动关麦秒数。老板/副总须先进入分店才能改。 */
export function useGuestMicIdlePage(session: Session, activeRegion = "all"): GuestMicIdlePageState {
  const api = useApi();
  const [data, setData] = useState<IdleResponse | null>(null);
  const [seconds, setSeconds] = useState("5");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedHint, setSavedHint] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const scopeQuery: ApiQuery = {
    hotel_id: session.hotelId ?? undefined,
    branch_id: idleBranchId(session, activeRegion),
  };
  const scopeKey = JSON.stringify(scopeQuery);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<IdleResponse>("/v1/hotel/guest-mic-idle", { query: scopeQuery });
      setData(res);
      setSeconds(String(res.idle_close_seconds ?? 5));
      setError(null);
    } catch (err: unknown) {
      setError(errorMessage(err, t("自动关麦设置加载失败")));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, scopeKey, tick]);

  useEffect(() => {
    setSavedHint(null);
    void load();
  }, [load]);

  const minSeconds = data?.min_seconds ?? 3;
  const maxSeconds = data?.max_seconds ?? 60;
  const needBranch =
    session.role === "branch_admin" ? false : Boolean(data?.need_branch) || activeRegion === "all";
  const canEdit = canSetGuestMicIdle(session.role) && !needBranch && data?.can_edit !== false;

  const save = async () => {
    if (!canEdit) return;
    const n = Number(seconds.trim());
    if (!seconds.trim() || !Number.isInteger(n) || n < minSeconds || n > maxSeconds) {
      setError(t("请填写 {min} 到 {max} 之间的整数秒", { min: minSeconds, max: maxSeconds }));
      return;
    }
    setBusy(true);
    setSavedHint(null);
    try {
      const res = await api<IdleResponse>("/v1/hotel/guest-mic-idle", {
        method: "PUT",
        query: scopeQuery,
        body: { idle_close_seconds: n },
      });
      setData(res);
      setSeconds(String(res.idle_close_seconds ?? n));
      setError(null);
      setSavedHint(t("已保存自动关麦时间"));
    } catch (err: unknown) {
      setError(errorMessage(err, t("保存失败")));
    } finally {
      setBusy(false);
    }
  };

  const notes = [
    data?.branch_name ? t("范围：{scope}", { scope: data.branch_name }) : "",
    t("这是本分店的统一设置，对本店全部客房 AI 账号生效。"),
    needBranch ? t("请先在左上角进入分店，再修改这项设置。") : "",
    t("开麦后如果连续这么多秒没有识别到有效语音，会自动关麦，和手动点关麦相同。"),
  ].filter(Boolean);

  return {
    title: t("自动关麦时间"),
    description: t("设置客房 AI 开麦后，多久没有识别到有效语音就自动关麦。默认 5 秒。"),
    notes,
    needBranch,
    canEdit,
    seconds,
    setSeconds: (value) => {
      setSeconds(value);
      setSavedHint(null);
    },
    minSeconds,
    maxSeconds,
    loading,
    busy,
    error,
    savedHint,
    save,
    reload: () => setTick((n) => n + 1),
  };
}
