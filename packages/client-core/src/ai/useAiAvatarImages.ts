import { useEffect, useState } from "react";
import { useApi, type ApiFn } from "../client";

type AvatarImages = {
  /** 胸像立绘（透明背景 PNG）；没有形象时为 null */
  portraitUrl: string | null;
  /** 方形头像（透明背景 PNG）；没有形象时为 null */
  iconUrl: string | null;
  /** 循环待机动画（透明 WebP）；没有则为 null，界面回落到立绘 */
  idleUrl: string | null;
  /** 循环说话动画（透明 WebP）；没有则为 null，说话时回落到 Idle 或立绘 */
  speakingUrl: string | null;
};

type FetchResponse = {
  data_url: string;
  has_idle?: boolean;
  has_speaking?: boolean;
  idle_rev?: number;
  speaking_rev?: number;
};

type CachedAvatar = AvatarImages & { idleRev: number; speakingRev: number };

const EMPTY: AvatarImages = { portraitUrl: null, iconUrl: null, idleUrl: null, speakingUrl: null };

/** 形象图一旦生成就不会变（换形象 = 换 id），所以按 id 缓存在内存里 */
const cache = new Map<string, CachedAvatar>();
const inflight = new Map<string, Promise<AvatarImages>>();
const POLL_MS = 5000;

/** 对客立绘：语音播放时用 Speaking，平时用 Idle；没有对应动画就回落到静图 */
export function pickGuestFigureUrl(art: AvatarImages, speaking: boolean): string | null {
  if (speaking && art.speakingUrl) return art.speakingUrl;
  return art.idleUrl ?? art.portraitUrl;
}

function viewOf(cached: CachedAvatar): AvatarImages {
  return {
    portraitUrl: cached.portraitUrl,
    iconUrl: cached.iconUrl,
    idleUrl: cached.idleUrl,
    speakingUrl: cached.speakingUrl,
  };
}

function sameImages(left: AvatarImages, right: AvatarImages): boolean {
  return (
    left.portraitUrl === right.portraitUrl &&
    left.iconUrl === right.iconUrl &&
    left.idleUrl === right.idleUrl &&
    left.speakingUrl === right.speakingUrl
  );
}

async function loadAvatarImages(api: ApiFn, avatarId: string): Promise<AvatarImages> {
  const meta = await api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, {
    query: { variant: "meta" },
  });
  const prev = cache.get(avatarId);
  const idleRev = meta.idle_rev ?? 0;
  const speakingRev = meta.speaking_rev ?? 0;
  if (prev && prev.idleRev === idleRev && prev.speakingRev === speakingRev) {
    return viewOf(prev);
  }
  const [portrait, icon, idle, speaking] = await Promise.all([
    prev?.portraitUrl
      ? Promise.resolve({ data_url: prev.portraitUrl })
      : api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`),
    prev?.iconUrl
      ? Promise.resolve({ data_url: prev.iconUrl })
      : api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, {
          query: { variant: "icon" },
        }),
    meta.has_idle
      ? api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, {
          query: { variant: "idle" },
        })
      : Promise.resolve(null),
    meta.has_speaking
      ? api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, {
          query: { variant: "speaking" },
        })
      : Promise.resolve(null),
  ]);
  const next: CachedAvatar = {
    portraitUrl: portrait.data_url,
    iconUrl: icon.data_url,
    idleUrl: idle?.data_url ?? null,
    speakingUrl: speaking?.data_url ?? null,
    idleRev,
    speakingRev,
  };
  cache.set(avatarId, next);
  return viewOf(next);
}

/**
 * 按形象 id 取 AI 的立绘、头像和可选动画（对客 AI 页用）。
 * 没有 id（没生成过形象）时返回空，界面回落到「姓氏首字」占位。
 * 动画版本会轮询，经理重做动画后对客页不用换形象 id 也能换上。
 */
export function useAiAvatarImages(avatarId: string | null | undefined): AvatarImages {
  const api = useApi();
  const [images, setImages] = useState<AvatarImages>(() =>
    avatarId ? (cache.get(avatarId) ? viewOf(cache.get(avatarId) as CachedAvatar) : EMPTY) : EMPTY,
  );

  useEffect(() => {
    if (!avatarId) {
      setImages(EMPTY);
      return;
    }
    const cached = cache.get(avatarId);
    if (cached) setImages(viewOf(cached));
    let cancelled = false;

    const pull = () => {
      let job = inflight.get(avatarId);
      if (!job) {
        job = loadAvatarImages(api, avatarId).finally(() => inflight.delete(avatarId));
        inflight.set(avatarId, job);
      }
      job
        .then((next) => {
          if (cancelled) return;
          // 轮询版本没变时不要换新对象，否则对客页每 5 秒整页重绘，动画形象会拖住采音
          setImages((prev) => (sameImages(prev, next) ? prev : next));
        })
        .catch(() => {
          /* 取不到就用占位，不打断对话 */
        });
    };

    pull();
    const timer = setInterval(pull, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, avatarId]);

  return images;
}
