/**
 * Expo Web（8081）走当前页同源，由 metro.config.js 代理到 API，
 * 否则 Chromium 跨域 duplex 流式请求体会直接 Failed to fetch。
 * 原生 App 仍直连 EXPO_PUBLIC_API_BASE_URL。
 */
export function resolveApiBase(): string {
  if (typeof window !== "undefined") {
    try {
      const { protocol, hostname, port } = window.location;
      const isLocalWeb =
        protocol.startsWith("http") &&
        (hostname === "localhost" || hostname === "127.0.0.1") &&
        (port === "8081" || port === "");
      if (isLocalWeb && port === "8081") return "";
    } catch {
      /* ignore */
    }
  }
  return (process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}
