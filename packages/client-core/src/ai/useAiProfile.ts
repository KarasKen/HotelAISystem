import { useEffect, useMemo, useState } from "react";
import { isAbortError, useApi } from "../client";
import type { Session } from "../session";

type AiMeResponse = {
  kind?: string;
  room_id?: string | null;
  stay_open?: boolean;
  avatar_id?: string | null;
} | null;

type ProfileSnapshot = {
  accountId: string;
  aiKind: string;
  roomId: string | undefined;
  stayOpen: boolean;
  avatarId: string | null;
};

export type AiProfile = {
  /** loading：还没拿到过画像；ready：已识别（之后请求失败也保持 ready 与上一次值） */
  status: "loading" | "ready";
  /** room | front_desk | broadcast；loading 时为 null */
  aiKind: string | null;
  /** 客房 AI 是否已开放住次；前台/播报恒为 true；loading 时为 null */
  stayOpen: boolean | null;
  /** 人设形象 id；没生成过形象为 null */
  avatarId: string | null;
  /** 已合并画像里 room_id 的 session（传给 GuestAiSurface） */
  session: Session;
};

const POLL_MS = 3000;

/**
 * 读 /v1/ai/me 并每 3 秒轮询：决定渲染「客房 AI / 前台 AI / 播报 AI」。
 * 请求失败或画像为空时保持上一次状态，不回落成「room + 关闭」。
 */
export function useAiProfile(session: Session): AiProfile {
  const api = useApi();
  const accountId = session.accountId;
  const [snapshot, setSnapshot] = useState<ProfileSnapshot | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    let inFlight = false;

    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const profile = await api<AiMeResponse>("/v1/ai/me", { signal: abort.signal });
        if (abort.signal.aborted) return;
        // 未拿到 AI 画像时不要当成「客房未开放」，避免串 token 时全员灰显
        if (!profile?.kind) return;
        const kind = profile.kind;
        const stayOpen = kind !== "room" ? true : Boolean(profile.stay_open);
        setSnapshot((prev) => {
          // room_id 为空时沿用旧值（只在有值时更新）
          const keepRoom = prev && prev.accountId === accountId ? prev.roomId : undefined;
          const next: ProfileSnapshot = {
            accountId,
            aiKind: kind,
            roomId: profile.room_id || keepRoom,
            stayOpen,
            avatarId: profile.avatar_id ?? null,
          };
          return prev &&
            prev.accountId === next.accountId &&
            prev.aiKind === next.aiKind &&
            prev.roomId === next.roomId &&
            prev.stayOpen === next.stayOpen &&
            prev.avatarId === next.avatarId
            ? prev
            : next;
        });
      } catch (err) {
        // 保持上一态，避免瞬时失败把播报/前台 AI 打成「客房未开放」
        if (isAbortError(err)) return;
      } finally {
        inFlight = false;
      }
    }

    void load();
    // 开房/退房后尽快同步 stay_open，以便对客页复位语音输入
    const timer = setInterval(() => {
      void load();
    }, POLL_MS);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [api, accountId]);

  // 换账号时丢弃上一账号的画像；token 刷新不重置（避免对客页被卸载）
  const current = snapshot && snapshot.accountId === accountId ? snapshot : null;
  const roomId = current?.roomId ?? session.roomId;
  const merged = useMemo<Session>(
    () => (roomId && roomId !== session.roomId ? { ...session, roomId } : session),
    [session, roomId],
  );

  if (!current) {
    return { status: "loading", aiKind: null, stayOpen: null, avatarId: null, session: merged };
  }
  return {
    status: "ready",
    aiKind: current.aiKind,
    stayOpen: current.stayOpen,
    avatarId: current.avatarId,
    session: merged,
  };
}
