/** 老分店、未填写时区时的默认值，保证已有用户行为不变 */
export const DEFAULT_BRANCH_TIMEZONE = "Asia/Shanghai";

const IANA_RE = /^[A-Za-z0-9_+\-/]{1,64}$/;

export function isValidTimeZone(value: string): boolean {
  const tz = value.trim();
  if (!IANA_RE.test(tz)) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** 写入时校验；空值回落到默认时区 */
export function normalizeBranchTimeZone(input?: string | null): string {
  const tz = input?.trim() ?? "";
  if (!tz) return DEFAULT_BRANCH_TIMEZONE;
  if (!isValidTimeZone(tz)) {
    throw new Error("INVALID_TIMEZONE");
  }
  return tz;
}

/** 读取时容错：库里若有脏数据，按默认时区算 */
export function safeBranchTimeZone(stored?: string | null): string {
  const tz = stored?.trim() ?? "";
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_BRANCH_TIMEZONE;
}

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function zonedParts(now: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: pick("hour"),
    minute: pick("minute"),
    second: pick("second"),
  };
}

/** 该时区墙钟相对 UTC 的毫秒偏移（东区为正） */
function tzOffsetMs(now: Date, timeZone: string): number {
  const parts = zonedParts(now, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - now.getTime();
}

/** 把某时区的墙钟时间换成 UTC 瞬时 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = wallAsUtc - tzOffsetMs(new Date(wallAsUtc), timeZone);
  const secondPass = wallAsUtc - tzOffsetMs(new Date(first), timeZone);
  return new Date(secondPass);
}

/** 该时区当天 00:00 对应的 UTC 瞬时，用于「今日」统计与每日上限 */
export function startOfZonedDay(now: Date, timeZone: string): Date {
  const parts = zonedParts(now, safeBranchTimeZone(timeZone));
  return zonedWallTimeToUtc(parts.year, parts.month, parts.day, 0, 0, 0, safeBranchTimeZone(timeZone));
}

/** 该时区当天从 00:00 起的分钟数，用于营业时段 */
export function zonedMinutesOfDay(now: Date, timeZone: string): number {
  const parts = zonedParts(now, safeBranchTimeZone(timeZone));
  return parts.hour * 60 + parts.minute;
}

/** 给 AI 看的当地时钟，例如 2026-12-29 21:05 */
export function formatHotelClock(now: Date, timeZone: string): string {
  const tz = safeBranchTimeZone(timeZone);
  const parts = zonedParts(now, tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** 该时区当前相对 UTC 的分钟偏移，给按日汇总兜底 */
export function timeZoneOffsetMinutes(now: Date, timeZone: string): number {
  return Math.round(tzOffsetMs(now, safeBranchTimeZone(timeZone)) / 60_000);
}

export function dateKeyInTimeZone(now: Date, timeZone: string): string {
  const parts = zonedParts(now, safeBranchTimeZone(timeZone));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}
