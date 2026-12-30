/** 老分店默认时区；与后端 DEFAULT_BRANCH_TIMEZONE 一致 */
export const DEFAULT_BRANCH_TIMEZONE = "Asia/Shanghai";

export const BRANCH_TIMEZONE_IDS = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "Asia/Bangkok",
  "Asia/Ho_Chi_Minh",
  "Asia/Jakarta",
  "Asia/Kuala_Lumpur",
  "Asia/Manila",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Rome",
  "Europe/Madrid",
  "Europe/Moscow",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Vancouver",
  "America/Mexico_City",
  "America/Sao_Paulo",
  "Australia/Sydney",
  "Australia/Melbourne",
  "Pacific/Auckland",
  "Africa/Johannesburg",
  "Africa/Cairo",
  "Europe/Istanbul",
  "UTC",
] as const;

export type BranchTimeZoneId = (typeof BRANCH_TIMEZONE_IDS)[number];

export const CUSTOM_TIMEZONE_OPTION = "__custom__";

export function isKnownBranchTimeZone(id: string): boolean {
  return (BRANCH_TIMEZONE_IDS as readonly string[]).includes(id);
}

export function isValidTimeZone(value: string): boolean {
  const tz = value.trim();
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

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

function tzOffsetMs(now: Date, timeZone: string): number {
  const parts = zonedParts(now, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - now.getTime();
}

export function dateKeyInTimeZone(now: Date, timeZone: string): string {
  const parts = zonedParts(now, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** 某时区日历日 00:00 的 UTC ISO，给 Token 历史按酒店当地日期查账 */
export function zonedDateStartIso(dateKey: string, timeZone: string): string {
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  const wallAsUtc = Date.UTC(y, m - 1, d, 0, 0, 0);
  const first = wallAsUtc - tzOffsetMs(new Date(wallAsUtc), timeZone);
  const second = wallAsUtc - tzOffsetMs(new Date(first), timeZone);
  return new Date(second).toISOString();
}

export function addDateKey(dateKey: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}
