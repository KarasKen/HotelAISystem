import { useCallback, useEffect, useState } from "react";
import type { ApiQuery } from "@hotel/api-client";
import { errorMessage, useApi } from "../../client";
import { t, tk } from "../../i18n";
import type { Session } from "../../session";
import {
  formatTokens,
  TOKEN_KIND_CHIPS,
  TOKEN_PURPOSE_CHIPS,
  tokenChipsView,
  useTokenUsageHistory,
  useTokenUsagePager,
  type TokenUsageHistoryState,
  type TokenUsageHistoryTarget,
  type TokenUsagePagerState,
} from "./tokenUsageHistory";

export type TokenUsagePeriod = "all" | "day" | "week" | "month" | "year";
export type TokenUsageScreen = "overview" | "ais" | "branches" | "history";

export type TokenUsageGroupRow = {
  id: string;
  title: string;
  tokensText: string;
};

export type TokenUsageStat = { label: string; value: string };

export type TokenUsageEntry = {
  id: Exclude<TokenUsageScreen, "overview">;
  title: string;
  subtitle: string;
  open: () => void;
};

export type TokenUsageListRow = {
  id: string;
  rank: number;
  title: string;
  subtitle: string;
  tokensText: string;
  shareText: string;
  /** 点开看该对象的历史明细；老板层 / 副总层不可点 */
  open: (() => void) | null;
};

export type TokenUsageListState = {
  title: string;
  hint: string;
  rows: TokenUsageListRow[];
  loading: boolean;
  error: string | null;
  emptyText: string | null;
  pager: TokenUsagePagerState | null;
};

type SummaryResponse = {
  scope?: { view?: string; label?: string; branch_id?: string | null };
  query?: { classified?: string | null };
  totals?: {
    total_tokens?: number;
    call_count?: number;
    avg_per_day?: number;
    week_tokens?: number;
    month_tokens?: number;
    year_tokens?: number;
    avg_per_week?: number;
    avg_per_month?: number;
    avg_per_year?: number;
  };
  without_ai?: { total_tokens: number; call_count: number };
  ai_count?: number;
  branch_count?: number;
  by_purpose?: Array<{ purpose: string; label: string; total_tokens: number; call_count: number }>;
  by_kind?: Array<{ kind: string; label: string; total_tokens: number; call_count: number }>;
};

type PagedResponse<T> = { page: number; page_size: number; total: number; items: T[] };

type AiItem = {
  ai_instance_id: string;
  ai_name: string;
  ai_kind_label?: string | null;
  branch_name?: string | null;
  total_tokens: number;
  call_count: number;
};

type BranchItem = {
  id: string;
  branch_id: string | null;
  name: string;
  is_layer: boolean;
  total_tokens: number;
  call_count: number;
};

const PERIODS: Array<{ id: TokenUsagePeriod; label: string }> = [
  { id: "all", label: tk("全部") },
  { id: "day", label: tk("今天") },
  { id: "week", label: tk("近一周") },
  { id: "month", label: tk("近一月") },
  { id: "year", label: tk("近一年") },
];

const LIST_PAGE_SIZE = 10;

function usageBranchId(session: Session, activeRegion: string): string | undefined {
  if (session.role === "branch_admin") return session.branchId ?? undefined;
  if (activeRegion !== "all") return activeRegion;
  return undefined;
}

export function canViewTokenUsage(role: string): boolean {
  return role === "hotel_owner" || role === "hotel_vp" || role === "branch_admin";
}

function usePagedList<T>(path: string, enabled: boolean, query: ApiQuery, reloadTick: number) {
  const api = useApi();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PagedResponse<T> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(query);

  useEffect(() => {
    setPage(1);
  }, [key]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    api<PagedResponse<T>>(path, { query: { ...query, page, page_size: LIST_PAGE_SIZE } })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, t("列表加载失败")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, path, enabled, key, page, reloadTick]);

  return { data, loading, error, page, setPage };
}

export type TokenUsagePageState = {
  screen: TokenUsageScreen;
  back: () => void;
  backText: string;
  title: string;
  description: string;
  loading: boolean;
  error: string | null;
  query: string;
  setQuery: (value: string) => void;
  classifiedHint: string | null;
  periods: Array<{ id: TokenUsagePeriod; label: string; active: boolean }>;
  setPeriod: (period: TokenUsagePeriod) => void;
  kindChips: Array<{ id: string; label: string; active: boolean }>;
  setKind: (kind: string) => void;
  purposeChips: Array<{ id: string; label: string; active: boolean }>;
  setPurpose: (purpose: string) => void;
  stats: TokenUsageStat[];
  entries: TokenUsageEntry[];
  unassignedText: string | null;
  purposeRows: TokenUsageGroupRow[];
  kindRows: TokenUsageGroupRow[];
  aiList: TokenUsageListState;
  branchList: TokenUsageListState;
  history: TokenUsageHistoryState;
  reload: () => void;
};

/** Token 用量检测：经理看本店，副总看管辖区域，老板看全店；进入分店后口径与经理相同。 */
export function useTokenUsagePage(session: Session, activeRegion = "all"): TokenUsagePageState {
  const api = useApi();
  const [stack, setStack] = useState<TokenUsageScreen[]>(["overview"]);
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<TokenUsagePeriod>("all");
  const [kind, setKind] = useState("");
  const [purpose, setPurpose] = useState("");
  const [historyTarget, setHistoryTarget] = useState<TokenUsageHistoryTarget | null>(null);
  const [historySeq, setHistorySeq] = useState(0);
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  const screen = stack[stack.length - 1] ?? "overview";
  const branchId = usageBranchId(session, activeRegion);
  const view =
    data?.scope?.view ??
    (session.role === "branch_admin" || activeRegion !== "all"
      ? "branch"
      : session.role === "hotel_vp"
        ? "vp_region"
        : "hotel");

  useEffect(() => {
    setStack(["overview"]);
    setHistoryTarget(null);
  }, [branchId]);

  const filterQuery: ApiQuery = {
    hotel_id: session.hotelId ?? undefined,
    branch_id: branchId,
    q: query.trim() || undefined,
    period,
    kind: kind || undefined,
    purpose: purpose || undefined,
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const summary = await api<SummaryResponse>("/v1/hotel/token-usage", { query: filterQuery });
      setData(summary);
      setError(null);
    } catch (err: unknown) {
      setError(errorMessage(err, t("用量加载失败")));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, JSON.stringify(filterQuery)]);

  useEffect(() => {
    void load();
  }, [load, tick]);

  const push = (next: TokenUsageScreen) => setStack((cur) => [...cur, next]);
  const openHistory = (target: TokenUsageHistoryTarget | null) => {
    setHistoryTarget(target);
    setHistorySeq((n) => n + 1);
    push("history");
  };

  const ais = usePagedList<AiItem>("/v1/hotel/token-usage/ais", screen === "ais", filterQuery, tick);
  const branches = usePagedList<BranchItem>(
    "/v1/hotel/token-usage/branches",
    screen === "branches",
    filterQuery,
    tick,
  );
  const aiPager = useTokenUsagePager(ais.page, ais.setPage, ais.data?.total ?? 0, LIST_PAGE_SIZE, (n) =>
    t("共 {n} 个 AI", { n }),
  );
  const branchPager = useTokenUsagePager(
    branches.page,
    branches.setPage,
    branches.data?.total ?? 0,
    LIST_PAGE_SIZE,
    (n) => t("共 {n} 项", { n }),
  );

  const history = useTokenUsageHistory({
    enabled: screen === "history",
    hotelId: session.hotelId ?? undefined,
    baseBranchId: branchId,
    target: historyTarget,
    clearTarget: () => setHistoryTarget(null),
    openSeq: historySeq,
    seedKind: kind,
    seedPurpose: purpose,
  });

  const totals = data?.totals;
  const totalTokens = totals?.total_tokens ?? 0;
  const shareText = (n: number) =>
    totalTokens > 0 && n > 0 ? t("占 {pct}%", { pct: Math.round((n / totalTokens) * 100) }) : "";
  const periodLabel = t(PERIODS.find((item) => item.id === period)?.label ?? tk("全部"));
  const ready = !loading && !error && Boolean(data);
  const statValue = (n: number | undefined) => (ready ? formatTokens(n) : "—");
  const callsText = (n: number | undefined) => t("{n} 次", { n: n ?? 0 });

  const description =
    view === "hotel"
      ? t("当前看全酒店总量。左上角切到某个分店后，查询范围与该店经理相同。")
      : view === "vp_region"
        ? t("当前看管辖区域用量。切到某个分店后，查询范围与该店经理相同。")
        : t("可查看本分店每个 AI 和整体的 Token 调用量。");

  const entries: TokenUsageEntry[] = [
    {
      id: "ais",
      title: t("各 AI 用量"),
      subtitle: data
        ? t("共 {n} 个 AI · 按用量从高到低", { n: data.ai_count ?? 0 })
        : t("按用量从高到低"),
      open: () => push("ais"),
    },
    ...(view === "branch"
      ? []
      : [
          {
            id: "branches" as const,
            title: t("分店用量"),
            subtitle: data
              ? t("共 {n} 家分店 · 按用量从高到低", { n: data.branch_count ?? 0 })
              : t("按用量从高到低"),
            open: () => push("branches"),
          },
        ]),
    {
      id: "history",
      title: t("历史记录"),
      subtitle: t("按日历查每天的调用明细"),
      open: () => openHistory(null),
    },
  ];

  const aiRows: TokenUsageListRow[] = (ais.data?.items ?? []).map((row, index) => ({
    id: row.ai_instance_id,
    rank: (ais.data!.page - 1) * ais.data!.page_size + index + 1,
    title: row.ai_name,
    subtitle: [row.ai_kind_label ?? "AI", view === "branch" ? "" : row.branch_name ?? "", callsText(row.call_count)]
      .filter(Boolean)
      .join(" · "),
    tokensText: formatTokens(row.total_tokens),
    shareText: shareText(row.total_tokens),
    open: () => openHistory({ type: "ai", id: row.ai_instance_id, name: row.ai_name }),
  }));

  const branchRows: TokenUsageListRow[] = (branches.data?.items ?? []).map((row, index) => ({
    id: row.id,
    rank: (branches.data!.page - 1) * branches.data!.page_size + index + 1,
    title: row.name,
    subtitle: row.is_layer
      ? t("{n} 次 · 不属于具体分店（多为知识整理）", { n: row.call_count })
      : callsText(row.call_count),
    tokensText: formatTokens(row.total_tokens),
    shareText: shareText(row.total_tokens),
    open:
      row.branch_id && !row.is_layer
        ? () => openHistory({ type: "branch", id: row.branch_id as string, name: row.name })
        : null,
  }));

  const listHint = [periodLabel, data?.query?.classified, t("点一行查看它的历史明细")].filter(Boolean).join(" · ");

  const screenTitle =
    screen === "ais"
      ? t("各 AI 用量")
      : screen === "branches"
        ? t("分店用量")
        : screen === "history"
          ? t("历史记录")
          : t("Token 用量");
  const scopeLabel = data?.scope?.label;

  return {
    screen,
    back: () => setStack((cur) => (cur.length > 1 ? cur.slice(0, -1) : cur)),
    backText:
      stack.length > 2
        ? stack[stack.length - 2] === "ais"
          ? t("← 返回各 AI 用量")
          : t("← 返回分店用量")
        : t("← 返回用量概览"),
    title: screenTitle,
    description: scopeLabel ? t("{scope}。{text}", { scope: scopeLabel, text: description }) : description,
    loading,
    error,
    query,
    setQuery,
    classifiedHint: data?.query?.classified ?? null,
    periods: PERIODS.map((item) => ({ id: item.id, label: t(item.label), active: item.id === period })),
    setPeriod,
    kindChips: tokenChipsView(TOKEN_KIND_CHIPS, kind),
    setKind,
    purposeChips: tokenChipsView(TOKEN_PURPOSE_CHIPS, purpose),
    setPurpose,
    stats: [
      { label: t("总量"), value: statValue(totals?.total_tokens) },
      { label: t("平均一天"), value: statValue(totals?.avg_per_day) },
      { label: t("一周消耗"), value: statValue(totals?.week_tokens) },
      { label: t("平均一周"), value: statValue(totals?.avg_per_week) },
      { label: t("一月消耗"), value: statValue(totals?.month_tokens) },
      { label: t("平均一月"), value: statValue(totals?.avg_per_month) },
      { label: t("一年消耗"), value: statValue(totals?.year_tokens) },
      { label: t("平均一年"), value: statValue(totals?.avg_per_year) },
    ],
    entries,
    unassignedText:
      (data?.without_ai?.call_count ?? 0) > 0
        ? t("未挂到具体 AI · {tokens} · {n} 次（多为知识整理）", {
            tokens: formatTokens(data?.without_ai?.total_tokens),
            n: data?.without_ai?.call_count ?? 0,
          })
        : null,
    purposeRows: (data?.by_purpose ?? []).map((row) => ({
      id: row.purpose,
      title: t(row.label),
      tokensText: `${formatTokens(row.total_tokens)} · ${callsText(row.call_count)}`,
    })),
    kindRows: (data?.by_kind ?? []).map((row) => ({
      id: row.kind,
      title: t(row.label),
      tokensText: `${formatTokens(row.total_tokens)} · ${callsText(row.call_count)}`,
    })),
    aiList: {
      title: t("各 AI 用量"),
      hint: listHint,
      rows: aiRows,
      loading: ais.loading,
      error: ais.error,
      emptyText: !ais.loading && ais.data && ais.data.total === 0 ? t("没有符合条件的 AI。") : null,
      pager: aiPager,
    },
    branchList: {
      title: t("分店用量"),
      hint: listHint,
      rows: branchRows,
      loading: branches.loading,
      error: branches.error,
      emptyText: !branches.loading && branches.data && branches.data.total === 0 ? t("没有可查看的分店。") : null,
      pager: branchPager,
    },
    history,
    reload: () => {
      setTick((n) => n + 1);
      history.reload();
    },
  };
}
