import { useCallback, useEffect, useState } from "react";
import type { ApiQuery } from "@hotel/api-client";
import { errorMessage, useApi } from "../../client";
import { t } from "../../i18n";
import type { Session } from "../../session";
import { formatTokens, TOKEN_KIND_CHIPS } from "./tokenUsageHistory";

export type TokenLimitRole = "owner" | "vp" | "manager";

export type TokenLimitKindItem = {
  ai_kind: string;
  ai_kind_label?: string | null;
  owner_limit: number | null;
  vp_limit: number | null;
  vp_varies: boolean;
  manager_limit: number | null;
  manager_varies: boolean;
  my_limit: number | null;
  effective_exact: boolean;
  effective_limit: number | null;
};

type LimitsResponse = {
  scope?: { view?: string; label?: string };
  my_role?: TokenLimitRole;
  items: TokenLimitKindItem[];
};

type Draft = { unlimited: boolean; value: string };

export type TokenLimitCardState = {
  kind: string;
  title: string;
  ownerText: string;
  vpText: string;
  managerText: string;
  effectiveText: string;
  unlimited: boolean;
  customValue: string;
  setUnlimited: (unlimited: boolean) => void;
  setCustomValue: (value: string) => void;
  options: Array<{ id: "unlimited" | "custom"; label: string; active: boolean }>;
  save: () => Promise<void>;
  busy: boolean;
  error: string | null;
  savedHint: string | null;
};

export type TokenLimitsPageState = {
  title: string;
  description: string;
  notes: string[];
  cards: TokenLimitCardState[];
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export function canSetDailyTokenLimit(role: string): boolean {
  return role === "hotel_owner" || role === "hotel_vp" || role === "branch_admin";
}

function limitBranchId(session: Session, activeRegion: string): string | undefined {
  if (session.role === "branch_admin") return session.branchId ?? undefined;
  if (activeRegion !== "all") return activeRegion;
  return undefined;
}

export function formatDailyLimit(n: number | null | undefined): string {
  return n == null ? t("无限") : formatTokens(n);
}

function kindLabel(kind: string): string {
  const chip = TOKEN_KIND_CHIPS.find((item) => item.id === kind);
  return chip ? t(chip.label) : kind;
}

function draftOf(item: TokenLimitKindItem): Draft {
  return { unlimited: item.my_limit == null, value: item.my_limit == null ? "" : String(item.my_limit) };
}

function roleNote(role: TokenLimitRole | undefined, sessionRole: string): string {
  if (role === "owner" || (!role && sessionRole === "hotel_owner")) return t("您改的是老板这一档，对全酒店生效。");
  if (role === "vp" || (!role && sessionRole === "hotel_vp")) return t("您改的是副总这一档，对您管辖的全部分店生效。");
  return t("您改的是经理这一档，只对本店生效。");
}

/** 老板 / 副总 / 经理按客房、前台、播报三类各设每日 Token 上限；该类每个 AI 账户每天各自封顶，实际取三档最小值。 */
export function useTokenLimitsPage(session: Session, activeRegion = "all"): TokenLimitsPageState {
  const api = useApi();
  const [data, setData] = useState<LimitsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busyKind, setBusyKind] = useState<string | null>(null);
  const [cardError, setCardError] = useState<Record<string, string | null>>({});
  const [savedKind, setSavedKind] = useState<string | null>(null);

  const scopeQuery: ApiQuery = {
    hotel_id: session.hotelId ?? undefined,
    branch_id: limitBranchId(session, activeRegion),
  };
  const scopeKey = JSON.stringify(scopeQuery);

  const applyData = useCallback((res: LimitsResponse) => {
    setData(res);
    setDrafts(Object.fromEntries(res.items.map((item) => [item.ai_kind, draftOf(item)])));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      applyData(await api<LimitsResponse>("/v1/hotel/token-limits", { query: scopeQuery }));
      setError(null);
    } catch (err: unknown) {
      setError(errorMessage(err, t("上限加载失败")));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, applyData, scopeKey, tick]);

  useEffect(() => {
    setCardError({});
    setSavedKind(null);
    void load();
  }, [load]);

  const updateDraft = (kind: string, patch: Partial<Draft>) => {
    setDrafts((prev) => ({ ...prev, [kind]: { ...(prev[kind] ?? { unlimited: true, value: "" }), ...patch } }));
    setSavedKind((prev) => (prev === kind ? null : prev));
  };

  const save = async (kind: string) => {
    const draft = drafts[kind];
    if (!draft) return;
    setCardError((prev) => ({ ...prev, [kind]: null }));
    setSavedKind(null);
    let body: { unlimited: boolean; daily_limit?: number };
    if (draft.unlimited) {
      body = { unlimited: true };
    } else {
      const n = Number(draft.value.trim());
      if (!draft.value.trim() || !Number.isInteger(n) || n < 0) {
        setCardError((prev) => ({ ...prev, [kind]: t("请填写 0 或更大的整数，或选择无限") }));
        return;
      }
      body = { unlimited: false, daily_limit: n };
    }
    setBusyKind(kind);
    try {
      applyData(
        await api<LimitsResponse>(`/v1/hotel/token-limits/${kind}`, { method: "PUT", query: scopeQuery, body }),
      );
      setSavedKind(kind);
    } catch (err: unknown) {
      setCardError((prev) => ({ ...prev, [kind]: errorMessage(err, t("保存失败")) }));
    } finally {
      setBusyKind(null);
    }
  };

  const view =
    data?.scope?.view ??
    (session.role === "branch_admin" || activeRegion !== "all" ? "branch" : session.role === "hotel_vp" ? "vp_region" : "hotel");
  const notes = [
    data?.scope?.label ? t("范围：{scope}", { scope: data.scope.label }) : "",
    roleNote(data?.my_role, session.role),
    view === "branch" ? "" : t("左上角切到分店可看该店的实际生效值。"),
    t("用满生效上限后，该 AI 当天不再调用大模型。"),
  ].filter(Boolean);

  const cards: TokenLimitCardState[] = (data?.items ?? []).map((item) => {
    const draft = drafts[item.ai_kind] ?? draftOf(item);
    const title = kindLabel(item.ai_kind);
    const varies = t("各店不同");
    return {
      kind: item.ai_kind,
      title,
      ownerText: t("酒店老板：{limit}", { limit: formatDailyLimit(item.owner_limit) }),
      vpText: t("副总：{limit}", { limit: item.vp_varies ? varies : formatDailyLimit(item.vp_limit) }),
      managerText: t("酒店经理：{limit}", {
        limit: item.manager_varies ? varies : formatDailyLimit(item.manager_limit),
      }),
      effectiveText: t("实际生效：{limit}", {
        limit: item.effective_exact ? formatDailyLimit(item.effective_limit) : t("各店取三者最小值"),
      }),
      unlimited: draft.unlimited,
      customValue: draft.value,
      setUnlimited: (unlimited) => updateDraft(item.ai_kind, { unlimited }),
      setCustomValue: (value) => updateDraft(item.ai_kind, { value }),
      options: [
        { id: "unlimited", label: t("无限"), active: draft.unlimited },
        { id: "custom", label: t("设置上限"), active: !draft.unlimited },
      ],
      save: () => save(item.ai_kind),
      busy: busyKind === item.ai_kind,
      error: cardError[item.ai_kind] ?? null,
      savedHint: savedKind === item.ai_kind ? t("已保存 {name} 的每日上限", { name: title }) : null,
    };
  });

  return {
    title: t("每日 Token 上限"),
    description: t(
      "按客房、前台、播报三类设每日 Token 上限，这一类的每个 AI 账户每天各自按此封顶。老板、副总、经理各设一档，实际取三者中最小的值。",
    ),
    notes,
    cards,
    loading,
    error,
    reload: () => setTick((n) => n + 1),
  };
}
