export type PlatformSession = {
  accessToken: string;
  refreshToken?: string;
  role: string;
  displayName: string;
  accountId: string;
};

const KEY = "hotel_platform_session";

export function loadPlatformSession(): PlatformSession | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PlatformSession) : null;
  } catch {
    return null;
  }
}

export function savePlatformSession(session: PlatformSession | null) {
  if (!session) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(session));
}

export function isPlatformRole(role: string) {
  return role === "system_admin" || role === "ops_admin" || role === "sub_ops_admin";
}
