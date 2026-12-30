import { useEffect, useState } from "react";
import { useHotelClient } from "./client";

export type AppBrandIcon = {
  available: boolean;
  version: string | null;
  url: string | null;
};

const EMPTY: AppBrandIcon = { available: false, version: null, url: null };

function absUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const root = base.replace(/\/$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

/** 登录页等处显示当前 App 图标。没有上传过就返回空。 */
export function useAppBrandIcon(): AppBrandIcon {
  const { api, baseUrl, platform } = useHotelClient();
  const [brand, setBrand] = useState<AppBrandIcon>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      api<{ available?: boolean; version?: string | null; icon_url?: string | null }>("/v1/app/icon/meta", {
        auth: "none",
      })
        .then((res) => {
          if (cancelled) return;
          if (!res.available || !res.icon_url) {
            setBrand(EMPTY);
            return;
          }
          const url = absUrl(baseUrl(), res.icon_url);
          setBrand({ available: true, version: res.version ?? null, url });
          if (res.version && platform.applyBrandIcon) {
            void platform.applyBrandIcon({ url, version: res.version }).catch(() => {
              /* 换图标失败不挡使用 */
            });
          }
        })
        .catch(() => {
          /* 图标检查失败不挡使用 */
        });
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, baseUrl, platform]);

  return brand;
}
