import { HotelApiClient } from "@hotel/api-client";
import { HotelRealtimeClient } from "@hotel/realtime-client";
import { loadClientEnv } from "@hotel/config";

const env = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

let token: string | null = localStorage.getItem("hotel_access_token");

export function setAccessToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem("hotel_access_token", t);
  else localStorage.removeItem("hotel_access_token");
}

export const api = new HotelApiClient({
  baseUrl: env.API_BASE_URL,
  staffTokenProvider: () => token,
});

export const realtime = new HotelRealtimeClient({
  url: env.API_BASE_URL,
  tokenProvider: async () => token,
});
