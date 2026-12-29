import { t, useAiProfile, type Session } from "@hotel/client-core";
import { BroadcastAiSurface } from "./BroadcastAiSurface";
import { GuestAiSurface } from "./GuestAiSurface";

/** AI 账号入口：识别客房 / 前台 / 播报 AI 后渲染对应页面（识别逻辑在 useAiProfile） */
export function AiSurfaceRouter(props: { session: Session; onLogout: () => void }) {
  const profile = useAiProfile(props.session);

  if (profile.status === "loading") {
    return (
      <div className="guest-ai-shell">
        <p className="muted">{t("正在识别 AI 类型…")}</p>
      </div>
    );
  }
  if (profile.aiKind === "broadcast") {
    return <BroadcastAiSurface session={props.session} onLogout={props.onLogout} />;
  }
  return (
    <GuestAiSurface
      session={profile.session}
      onLogout={props.onLogout}
      {...(profile.aiKind ? { aiKind: profile.aiKind } : {})}
      stayOpen={profile.stayOpen}
      avatarId={profile.avatarId}
    />
  );
}
