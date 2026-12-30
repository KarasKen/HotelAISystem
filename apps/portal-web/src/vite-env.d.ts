/// <reference types="vite/client" />

/** PC 端 App 的外壳注入（apps/desktop/preload.cjs）；网页版没有 */
interface Window {
  hotelDesktop?: {
    serverUrl: string;
    appVersion: string;
    openServerSettings(): Promise<void>;
    installUpdate(pkg: { url: string; sha256: string | null }): Promise<void>;
    applyBrandIcon(icon: { url: string; version: string }): Promise<void>;
  };
}
