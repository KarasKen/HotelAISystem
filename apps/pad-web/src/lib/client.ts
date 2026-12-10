import { HotelApiClient } from "@hotel/api-client";
import { HotelRealtimeClient } from "@hotel/realtime-client";
import { loadClientEnv } from "@hotel/config";

const env = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

let staffToken: string | null = null;
let guestToken: string | null = null;

export function setStaffToken(token: string | null) {
  staffToken = token;
}
export function setGuestToken(token: string | null) {
  guestToken = token;
}

export const api = new HotelApiClient({
  baseUrl: env.API_BASE_URL,
  staffTokenProvider: () => staffToken,
  guestTokenProvider: () => guestToken,
});

export const realtime = new HotelRealtimeClient({
  url: env.API_BASE_URL,
  tokenProvider: async () => staffToken ?? guestToken,
  path: "/socket.io",
});
