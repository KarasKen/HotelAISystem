import { useCallback, useEffect, useMemo, useState } from "react";
import { intlLocale, t } from "../i18n";

/** 首屏只渲染最近这么多条，再往上滚才把更早的刷出来 */
export const CHAT_WINDOW_INITIAL = 40;
export const CHAT_WINDOW_PAGE = 30;
/** 间隔超过这个时长再插一条时间戳，贴近微信 */
const STAMP_GAP_MS = 5 * 60 * 1000;

export type ChatTimelineRow<T> =
  | { kind: "stamp"; id: string; label: string }
  | { kind: "msg"; id: string; item: T };

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function formatStamp(date: Date, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(intlLocale(), { ...opts, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  } catch {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
}

/** 微信式时间条：今天只显示时刻；昨天 / 本周 / 更早带日期 */
export function chatTimeStampLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hm = formatStamp(date, {});
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (diffDays === 0) return hm;
  if (diffDays === 1) return t("昨天 {time}", { time: hm });
  if (diffDays > 1 && diffDays < 7) {
    try {
      return `${new Intl.DateTimeFormat(intlLocale(), { weekday: "long" }).format(date)} ${hm}`;
    } catch {
      return formatStamp(date, {});
    }
  }
  if (date.getFullYear() === now.getFullYear()) return formatStamp(date, { month: "long", day: "numeric" });
  return formatStamp(date, { year: "numeric", month: "long", day: "numeric" });
}

function shouldStamp(prevAt: string | null | undefined, at: string | null | undefined): boolean {
  if (!at?.trim()) return false;
  if (!prevAt?.trim()) return true;
  const a = new Date(prevAt).getTime();
  const b = new Date(at).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  if (startOfDay(new Date(a)) !== startOfDay(new Date(b))) return true;
  return b - a >= STAMP_GAP_MS;
}

/**
 * 只对可见窗口建行：时间条 + 消息。更早的消息不进 DOM，滚到顶再扩窗口。
 */
export function buildChatTimelineRows<T extends { id: string; createdAt?: string | null }>(
  items: T[],
  visibleStart: number,
  now = new Date(),
): ChatTimelineRow<T>[] {
  const start = Math.max(0, Math.min(visibleStart, items.length));
  const slice = items.slice(start);
  const rows: ChatTimelineRow<T>[] = [];
  let prevAt: string | null = start > 0 ? (items[start - 1]?.createdAt ?? null) : null;
  for (const item of slice) {
    const at = item.createdAt ?? null;
    if (shouldStamp(prevAt, at) && at) {
      const label = chatTimeStampLabel(at, now);
      if (label) rows.push({ kind: "stamp", id: `stamp-${item.id}`, label });
    }
    rows.push({ kind: "msg", id: item.id, item });
    if (at) prevAt = at;
  }
  return rows;
}

/** 会话窗口：默认只露最近若干条；threadKey 一变就复位 */
export function useChatMessageWindow(total: number, threadKey: string) {
  const [visibleTail, setVisibleTail] = useState(CHAT_WINDOW_INITIAL);

  useEffect(() => {
    setVisibleTail(CHAT_WINDOW_INITIAL);
  }, [threadKey]);

  useEffect(() => {
    setVisibleTail((n) => Math.max(n, Math.min(total, CHAT_WINDOW_INITIAL)));
  }, [total]);

  const visibleStart = Math.max(0, total - visibleTail);
  const hasOlder = visibleStart > 0;

  const expandOlder = useCallback(() => {
    setVisibleTail((n) => Math.min(total, n + CHAT_WINDOW_PAGE));
  }, [total]);

  return useMemo(
    () => ({ visibleStart, hasOlder, expandOlder, visibleTail }),
    [visibleStart, hasOlder, expandOlder, visibleTail],
  );
}
