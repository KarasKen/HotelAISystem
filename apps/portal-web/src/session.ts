export type Session = {
  accessToken: string;
  refreshToken?: string;
  role: string;
  displayName: string;
  accountId: string;
  hotelId: string | null;
  branchId: string | null;
  hotelOwnerId: string | null;
  kind: "account" | "guest";
  stayId?: string;
  roomId?: string;
};

const KEY = "hotel_portal_session";

export function loadSession(): Session | null {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null) {
  if (!session) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(session));
}
