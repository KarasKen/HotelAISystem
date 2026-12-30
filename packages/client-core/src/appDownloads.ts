import { useEffect, useState } from "react";
import { useHotelClient } from "./client";

export type AppDownloadOs = "android" | "windows" | "ios";

export type AppDownloadItem = {
  os: AppDownloadOs;
  available: boolean;
  comingSoon: boolean;
  version: string | null;
  href: string | null;
};

type ReleaseCheck = {
  latest_version?: string;
  package_url?: string | null;
};

const EMPTY: AppDownloadItem[] = [
  { os: "android", available: false, comingSoon: false, version: null, href: null },
  { os: "windows", available: false, comingSoon: false, version: null, href: null },
  { os: "ios", available: false, comingSoon: true, version: null, href: null },
];

function absUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const root = base.replace(/\/$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

async function loadPlatform(
  api: ReturnType<typeof useHotelClient>["api"],
  platform: "mobile" | "desktop",
): Promise<{ available: boolean; version: string | null }> {
  const res = await api<ReleaseCheck>("/v1/app/release", {
    query: { platform, version: "0.0.0" },
    auth: "none",
  });
  const version = res.latest_version && res.latest_version !== "0.0.0" ? res.latest_version : null;
  return { available: Boolean(res.package_url), version };
}

/** 网页登录页用：分别读取安卓、Windows 是否已有可下载安装包。iOS 下阶段再打包。 */
export function useAppDownloads(): AppDownloadItem[] {
  const { api, baseUrl } = useHotelClient();
  const [items, setItems] = useState<AppDownloadItem[]>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      Promise.all([loadPlatform(api, "mobile"), loadPlatform(api, "desktop")])
        .then(([android, windows]) => {
          if (cancelled) return;
          setItems([
            {
              os: "android",
              available: android.available,
              comingSoon: false,
              version: android.version,
              href: android.available ? absUrl(baseUrl(), "/v1/app/download?os=android") : null,
            },
            {
              os: "windows",
              available: windows.available,
              comingSoon: false,
              version: windows.version,
              href: windows.available ? absUrl(baseUrl(), "/v1/app/download?os=windows") : null,
            },
            { os: "ios", available: false, comingSoon: true, version: null, href: null },
          ]);
        })
        .catch(() => {
          /* 下载入口检查失败不挡登录 */
        });
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, baseUrl]);

  return items;
}
