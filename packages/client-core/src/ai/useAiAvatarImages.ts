import { useEffect, useState } from "react";
import { useApi } from "../client";

type AvatarImages = {
  /** 胸像立绘（透明背景 PNG）；没有形象时为 null */
  portraitUrl: string | null;
  /** 方形头像（透明背景 PNG）；没有形象时为 null */
  iconUrl: string | null;
};

type FetchResponse = { data_url: string };

const EMPTY: AvatarImages = { portraitUrl: null, iconUrl: null };

/** 形象图一旦生成就不会变（换形象 = 换 id），所以按 id 缓存在内存里，轮询画像时不会重复下载 */
const cache = new Map<string, AvatarImages>();
const inflight = new Map<string, Promise<AvatarImages>>();

/**
 * 按形象 id 取 AI 的立绘和头像（对客 AI 页用）。
 * 没有 id（没生成过形象）时返回空，界面回落到「姓氏首字」占位。
 */
export function useAiAvatarImages(avatarId: string | null | undefined): AvatarImages {
  const api = useApi();
  const [images, setImages] = useState<AvatarImages>(() =>
    avatarId ? (cache.get(avatarId) ?? EMPTY) : EMPTY,
  );

  useEffect(() => {
    if (!avatarId) {
      setImages(EMPTY);
      return;
    }
    const cached = cache.get(avatarId);
    if (cached) {
      setImages(cached);
      return;
    }
    let cancelled = false;
    let job = inflight.get(avatarId);
    if (!job) {
      job = Promise.all([
        api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`),
        api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, {
          query: { variant: "icon" },
        }),
      ])
        .then(([portrait, icon]) => {
          const next: AvatarImages = { portraitUrl: portrait.data_url, iconUrl: icon.data_url };
          cache.set(avatarId, next);
          return next;
        })
        .finally(() => inflight.delete(avatarId));
      inflight.set(avatarId, job);
    }
    job
      .then((next) => {
        if (!cancelled) setImages(next);
      })
      .catch(() => {
        /* 取不到就用占位，不打断对话 */
      });
    return () => {
      cancelled = true;
    };
  }, [api, avatarId]);

  return images;
}
