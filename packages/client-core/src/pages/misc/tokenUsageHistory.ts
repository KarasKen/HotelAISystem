import { useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { intlLocale, t, tk } from "../../i18n";
import { formatTime } from "../../labels";
import { addDateKey, dateKeyInTimeZone, zonedDateStartIso } from "../../timezone";

export function formatTokens(n: number | undefined): string {
  return `${Math.round(n ?? 0).toLocaleString(intlLocale())} Token`;
}

export const TOKEN_KIND_CHIPS = [
  { id: "", label: tk("全部类型") },
  { id: "room", label: tk("客房 AI") },
  { id: "front_desk", label: tk("前台 AI") },
  { id: "broadcast", label: tk("播报 AI") },
];

export const TOKEN_PURPOSE_CHIPS = [
  { id: "", label: tk("全部用途") },
  { id: "guest_chat", label: tk("对客对话") },
  { id: "staff_judge", label: tk("任务判断") },
  { id: "knowledge_graph", label: tk("知识整理") },
  { id: "translate", label: tk("内容翻译") },
];

/** 筛选芯片：翻译 tk() 原文并标出当前选中项 */
export function tokenChipsView(
  chips: ReadonlyArray<{ id: string; label: string }>,
  activeId: string,
): Array<{ id: string; label: string; active: boolean }> {
  return chips.map((item) => ({ id: item.id, label: t(item.label), active: item.id === activeId }));
}

export type TokenUsagePagerState = {
  totalPages: number;
  totalText: string;
  pageInput: string;
  setPageInput: (value: string) => void;
  goToPage: (raw: string) => void;
  canPrev: boolean;
  canNext: boolean;
  prevPage: () => void;
  nextPage: () => void;
};

/** 翻页 + 手动输入页码；输入越界时夹到首页 / 末页，非数字恢复当前页 */
export function useTokenUsagePager(
  page: number,
  setPage: (page: number) => void,
  total: number,
  pageSize: number,
  /** 总数文案，如 (n) => t("共 {n} 笔", { n }) */
  totalLabel: (total: number) => string,
): TokenUsagePagerState | null {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);
  const [pageInput, setPageInput] = useState(String(current));

  useEffect(() => {
    setPageInput(String(current));
  }, [current]);

  if (total <= 0) return null;
  const go = (next: number) => {
    const clamped = Math.min(totalPages, Math.max(1, next));
    setPage(clamped);
    setPageInput(String(clamped));
  };
  return {
    totalPages,
    totalText: totalLabel(total),
    pageInput,
    setPageInput,
    goToPage: (raw: string) => {
      const n = Number.parseInt(raw.trim(), 10);
      if (Number.isNaN(n)) setPageInput(String(current));
      else go(n);
    },
    canPrev: current > 1,
    canNext: current < totalPages,
    prevPage: () => go(current - 1),
    nextPage: () => go(current + 1),
  };
}

const HISTORY_PAGE_SIZE = 20;
const MAX_RANGE_DAYS = 366;

/** 日历表头（周一起）。界面拿它当 React key，窄写法有重复（英文 T/S）时退回短写法 */
function calendarHead(): string[] {
  const monday = new Date(2024, 0, 1);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const narrow = new Intl.DateTimeFormat(intlLocale(), { weekday: "narrow" });
  const names = days.map((d) => narrow.format(d));
  if (new Set(names).size === names.length) return names;
  const short = new Intl.DateTimeFormat(intlLocale(), { weekday: "short" });
  return days.map((d) => short.format(d));
}

type PresetId = "today" | "d7" | "d30" | "month" | "last_month" | "year";

const PRESETS: Array<{ id: PresetId; label: string }> = [
  { id: "today", label: tk("今天") },
  { id: "d7", label: tk("近7天") },
  { id: "d30", label: tk("近30天") },
  { id: "month", label: tk("本月") },
  { id: "last_month", label: tk("上月") },
  { id: "year", label: tk("今年") },
];

/** 从 AI / 分店列表点进来时只看该对象 */
export type TokenUsageHistoryTarget =
  | { type: "ai"; id: string; name: string }
  | { type: "branch"; id: string; name: string };

export type TokenUsageCalendarCell = {
  key: string;
  day: number | null;
  inRange: boolean;
  isStart: boolean;
  isEnd: boolean;
  isPending: boolean;
  isToday: boolean;
  disabled: boolean;
  hasUsage: boolean;
  tokensText: string;
  pick: () => void;
};

export type TokenUsageStatementItem = {
  id: string;
  time: string;
  title: string;
  meta: string[];
  tokensText: string;
};

export type TokenUsageStatementGroup = {
  key: string;
  title: string;
  subtotalText: string;
  items: TokenUsageStatementItem[];
};

export type TokenUsageHistoryState = {
  loading: boolean;
  error: string | null;
  targetText: string | null;
  clearTarget: () => void;
  presets: Array<{ id: string; label: string; active: boolean; apply: () => void }>;
  monthTitle: string;
  weekHead: string[];
  weeks: TokenUsageCalendarCell[][];
  canPrevMonth: boolean;
  canNextMonth: boolean;
  prevMonth: () => void;
  nextMonth: () => void;
  pickHint: string;
  rangeText: string;
  summary: Array<{ label: string; value: string }>;
  kindChips: Array<{ id: string; label: string; active: boolean }>;
  setKind: (kind: string) => void;
  purposeChips: Array<{ id: string; label: string; active: boolean }>;
  setPurpose: (purpose: string) => void;
  groups: TokenUsageStatementGroup[];
  emptyText: string | null;
  pager: TokenUsagePagerState | null;
  reload: () => void;
};

export type TokenUsageHistoryOptions = {
  enabled: boolean;
  hotelId: string | undefined;
  /** 当前所在分店（经理本店或老板 / 副总切进的分店） */
  baseBranchId: string | undefined;
  target: TokenUsageHistoryTarget | null;
  clearTarget: () => void;
  /** 每次进入历史页递增，用来带入概览上的类型 / 用途筛选 */
  openSeq: number;
  seedKind: string;
  seedPurpose: string;
};

type RecordsResponse = {
  scope?: { view?: string; label?: string };
  summary?: {
    total_tokens: number;
    prompt_tokens: number;
    completion_tokens: number;
    call_count: number;
    estimated_count?: number;
  };
  page: number;
  page_size: number;
  total: number;
  items: Array<{
    id: string;
    created_at: string;
    branch_name?: string | null;
    ai_name?: string | null;
    ai_kind_label?: string | null;
    purpose_label?: string | null;
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens: number;
    estimated?: boolean;
  }>;
};

type DailyResponse = {
  timezone?: string;
  today?: string;
  days: Array<{ date: string; total_tokens: number; call_count: number }>;
};
type TimezoneResponse = { need_branch?: boolean; timezone?: string };
type DayTotal = { tokens: number; calls: number };

function dayStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function toKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fromKey(key: string): Date {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function daysBetween(start: string, end: string): number {
  return Math.round((fromKey(end).getTime() - fromKey(start).getTime()) / 86_400_000) + 1;
}

function shortTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function presetRange(id: PresetId, today: Date): { start: string; end: string } {
  const end = toKey(today);
  if (id === "today") return { start: end, end };
  if (id === "d7") return { start: toKey(addDays(today, -6)), end };
  if (id === "d30") return { start: toKey(addDays(today, -29)), end };
  if (id === "month") return { start: toKey(new Date(today.getFullYear(), today.getMonth(), 1)), end };
  if (id === "last_month") {
    return {
      start: toKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
      end: toKey(new Date(today.getFullYear(), today.getMonth(), 0)),
    };
  }
  return { start: toKey(new Date(today.getFullYear(), 0, 1)), end };
}

function dayTitle(key: string, todayKey: string): string {
  const label = new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric", weekday: "short" }).format(
    fromKey(key),
  );
  if (key === todayKey) return t("今天 · {date}", { date: label });
  if (key === toKey(addDays(fromKey(todayKey), -1))) return t("昨天 · {date}", { date: label });
  return label;
}

function toDayMap(res: DailyResponse | null): Map<string, DayTotal> {
  return new Map((res?.days ?? []).map((row) => [row.date, { tokens: row.total_tokens, calls: row.call_count }]));
}

/** Token 历史记录：日历选日期区间，按天分组列出调用明细（类似银行查账） */
export function useTokenUsageHistory(options: TokenUsageHistoryOptions): TokenUsageHistoryState {
  const { enabled, hotelId, baseBranchId, target, clearTarget, openSeq, seedKind, seedPurpose } = options;
  const api = useApi();
  const [hotelTz, setHotelTz] = useState<string | null>(null);
  const todayKey = hotelTz ? dateKeyInTimeZone(new Date(), hotelTz) : toKey(dayStart(new Date()));
  const today = fromKey(todayKey);
  const [range, setRange] = useState(() => presetRange("month", dayStart(new Date())));
  const [pending, setPending] = useState<string | null>(null);
  const [viewMonth, setViewMonth] = useState(() => ({ y: today.getFullYear(), m: today.getMonth() }));
  const [kind, setKind] = useState(seedKind);
  const [purpose, setPurpose] = useState(seedPurpose);
  const [page, setPage] = useState(1);
  const [records, setRecords] = useState<RecordsResponse | null>(null);
  const [rangeDays, setRangeDays] = useState<Map<string, DayTotal>>(new Map());
  const [monthDays, setMonthDays] = useState<Map<string, DayTotal>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setKind(seedKind);
    setPurpose(seedPurpose);
    setPage(1);
    // 只在每次进入历史页时带入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSeq]);

  useEffect(() => {
    setPage(1);
  }, [target?.type, target?.id, kind, purpose, baseBranchId]);

  const tzOffset = -new Date().getTimezoneOffset();
  const branchId = target?.type === "branch" ? target.id : baseBranchId;
  const aiId = target?.type === "ai" ? target.id : undefined;
  const baseQuery = {
    hotel_id: hotelId,
    branch_id: branchId,
    ai_instance_id: aiId,
    kind: kind || undefined,
    purpose: purpose || undefined,
    tz_offset: tzOffset,
  };
  const baseKey = JSON.stringify(baseQuery);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    api<TimezoneResponse>("/v1/hotel/timezone", {
      query: { hotel_id: hotelId, branch_id: branchId },
    })
      .then((res) => {
        if (cancelled) return;
        const tz = !res.need_branch && res.timezone?.trim() ? res.timezone.trim() : null;
        setHotelTz(tz);
        if (tz) {
          const anchor = fromKey(dateKeyInTimeZone(new Date(), tz));
          setRange(presetRange("month", anchor));
          setViewMonth({ y: anchor.getFullYear(), m: anchor.getMonth() });
        }
      })
      .catch(() => {
        if (!cancelled) setHotelTz(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, enabled, hotelId, branchId]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const rangeQuery = {
      ...baseQuery,
      start_at: hotelTz ? zonedDateStartIso(range.start, hotelTz) : fromKey(range.start).toISOString(),
      end_at: hotelTz
        ? zonedDateStartIso(addDateKey(range.end, 1), hotelTz)
        : addDays(fromKey(range.end), 1).toISOString(),
    };
    setLoading(true);
    Promise.all([
      api<RecordsResponse>("/v1/hotel/token-usage/records", {
        query: { ...rangeQuery, page, page_size: HISTORY_PAGE_SIZE },
      }),
      api<DailyResponse>("/v1/hotel/token-usage/daily", { query: rangeQuery }),
    ])
      .then(([recordsRes, dailyRes]) => {
        if (cancelled) return;
        setRecords(recordsRes);
        setRangeDays(toDayMap(dailyRes));
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, t("历史记录加载失败")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, enabled, baseKey, range.start, range.end, page, tick, hotelTz]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const monthStart = `${viewMonth.y}-${String(viewMonth.m + 1).padStart(2, "0")}-01`;
    const nextMonth =
      viewMonth.m === 11
        ? `${viewMonth.y + 1}-01-01`
        : `${viewMonth.y}-${String(viewMonth.m + 2).padStart(2, "0")}-01`;
    const start = new Date(viewMonth.y, viewMonth.m, 1);
    const end = new Date(viewMonth.y, viewMonth.m + 1, 1);
    api<DailyResponse>("/v1/hotel/token-usage/daily", {
      query: {
        ...baseQuery,
        start_at: hotelTz ? zonedDateStartIso(monthStart, hotelTz) : start.toISOString(),
        end_at: hotelTz ? zonedDateStartIso(nextMonth, hotelTz) : end.toISOString(),
      },
    })
      .then((res) => {
        if (!cancelled) setMonthDays(toDayMap(res));
      })
      .catch(() => {
        if (!cancelled) setMonthDays(new Map());
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, enabled, baseKey, viewMonth.y, viewMonth.m, tick, hotelTz]);

  const pick = (key: string) => {
    if (key > todayKey) return;
    setPage(1);
    if (!pending) {
      setRange({ start: key, end: key });
      setPending(key);
      return;
    }
    setPending(null);
    if (key === pending) return;
    let [start, end] = key < pending ? [key, pending] : [pending, key];
    if (daysBetween(start, end) > MAX_RANGE_DAYS) start = toKey(addDays(fromKey(end), -(MAX_RANGE_DAYS - 1)));
    setRange({ start, end });
  };

  const applyPreset = (id: PresetId) => {
    const next = presetRange(id, today);
    setRange(next);
    setPending(null);
    setPage(1);
    const endDate = fromKey(next.end);
    setViewMonth({ y: endDate.getFullYear(), m: endDate.getMonth() });
  };

  const first = new Date(viewMonth.y, viewMonth.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(viewMonth.y, viewMonth.m + 1, 0).getDate();
  const cells: TokenUsageCalendarCell[] = [];
  for (let i = 0; i < lead; i += 1) cells.push(blankCell(`lead-${i}`));
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = toKey(new Date(viewMonth.y, viewMonth.m, day));
    const usage = monthDays.get(key);
    cells.push({
      key,
      day,
      inRange: key >= range.start && key <= range.end,
      isStart: key === range.start,
      isEnd: key === range.end,
      isPending: key === pending,
      isToday: key === todayKey,
      disabled: key > todayKey,
      hasUsage: (usage?.calls ?? 0) > 0,
      tokensText: usage && usage.calls > 0 ? shortTokens(usage.tokens) : "",
      pick: () => pick(key),
    });
  }
  while (cells.length % 7 !== 0) cells.push(blankCell(`tail-${cells.length}`));
  const weeks: TokenUsageCalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const summary = records?.summary;
  const spanDays = daysBetween(range.start, range.end);
  const groups: TokenUsageStatementGroup[] = [];
  for (const row of records?.items ?? []) {
    const key = hotelTz ? dateKeyInTimeZone(new Date(row.created_at), hotelTz) : toKey(new Date(row.created_at));
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const day = rangeDays.get(key);
      group = {
        key,
        title: dayTitle(key, todayKey),
        subtotalText: day ? [formatTokens(day.tokens), t("{n} 笔", { n: day.calls })].join(" · ") : "",
        items: [],
      };
      groups.push(group);
    }
    group.items.push({
      id: row.id,
      time: formatTime(row.created_at),
      title: row.ai_name || (row.purpose_label ? t(row.purpose_label) : t("调用")),
      meta: [
        row.purpose_label ? t(row.purpose_label) : "",
        row.ai_kind_label ? t(row.ai_kind_label) : "",
        row.branch_name ?? "",
        t("输入 {prompt} / 输出 {completion}", {
          prompt: row.prompt_tokens ?? 0,
          completion: row.completion_tokens ?? 0,
        }),
        row.estimated ? t("估算") : "",
      ].filter(Boolean),
      tokensText: formatTokens(row.total_tokens),
    });
  }

  const pager = useTokenUsagePager(page, setPage, records?.total ?? 0, HISTORY_PAGE_SIZE, (n) =>
    t("共 {n} 笔", { n }),
  );
  const nowMonth = today.getFullYear() * 12 + today.getMonth();
  const shownMonth = viewMonth.y * 12 + viewMonth.m;
  const ready = Boolean(records) && !error;

  return {
    loading,
    error,
    targetText: target
      ? target.type === "ai"
        ? t("只看 AI：{name}", { name: target.name })
        : t("只看分店：{name}", { name: target.name })
      : null,
    clearTarget,
    presets: PRESETS.map((item) => {
      const preset = presetRange(item.id, today);
      return {
        id: item.id,
        label: t(item.label),
        active: !pending && preset.start === range.start && preset.end === range.end,
        apply: () => applyPreset(item.id),
      };
    }),
    monthTitle: new Intl.DateTimeFormat(intlLocale(), { year: "numeric", month: "long" }).format(
      new Date(viewMonth.y, viewMonth.m, 1),
    ),
    weekHead: calendarHead(),
    weeks,
    canPrevMonth: shownMonth > nowMonth - 120,
    canNextMonth: shownMonth < nowMonth,
    prevMonth: () => setViewMonth(({ y, m }) => (m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 })),
    nextMonth: () => {
      if (shownMonth >= nowMonth) return;
      setViewMonth(({ y, m }) => (m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }));
    },
    pickHint: pending ? t("再点一天作为另一端，点同一天只看当天") : t("点日期只看当天，再点另一天即选出区间"),
    rangeText:
      range.start === range.end
        ? range.start
        : t("{start} 至 {end}（{n} 天）", { start: range.start, end: range.end, n: spanDays }),
    summary: [
      { label: t("合计"), value: ready ? formatTokens(summary?.total_tokens) : "—" },
      { label: t("笔数"), value: ready ? t("{n} 笔", { n: summary?.call_count ?? 0 }) : "—" },
      { label: t("日均"), value: ready ? formatTokens((summary?.total_tokens ?? 0) / spanDays) : "—" },
      {
        label: t("输入 / 输出"),
        value: ready
          ? `${(summary?.prompt_tokens ?? 0).toLocaleString(intlLocale())} / ${(summary?.completion_tokens ?? 0).toLocaleString(intlLocale())}`
          : "—",
      },
    ],
    kindChips: tokenChipsView(TOKEN_KIND_CHIPS, kind),
    setKind,
    purposeChips: tokenChipsView(TOKEN_PURPOSE_CHIPS, purpose),
    setPurpose,
    groups,
    emptyText: !loading && ready && groups.length === 0 ? t("这段日期没有调用记录。") : null,
    pager,
    reload: () => setTick((n) => n + 1),
  };
}

function blankCell(key: string): TokenUsageCalendarCell {
  return {
    key,
    day: null,
    inRange: false,
    isStart: false,
    isEnd: false,
    isPending: false,
    isToday: false,
    disabled: true,
    hasUsage: false,
    tokensText: "",
    pick: () => undefined,
  };
}
