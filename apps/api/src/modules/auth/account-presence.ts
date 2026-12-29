/** 超过这个时间没有心跳，就视为不在线。心跳周期约 20 秒。 */
export const ACCOUNT_ONLINE_WINDOW_MS = 50_000;

export function isAccountOnline(lastSeenAt: Date | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;
  return now - lastSeenAt.getTime() <= ACCOUNT_ONLINE_WINDOW_MS;
}
