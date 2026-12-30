import { useEffect, type ReactNode } from "react";
import { HotelClientProvider, roleLabel, t, useAppShell, useConnectionNotice, useLocale } from "@hotel/client-core";
import { AiSurfaceRouter } from "./AiSurfaceRouter";
import { hotelClient, openServerSettings } from "./client";
import { GuestAiSurface } from "./GuestAiSurface";
import { LoginScreen } from "./LoginScreen";
import { PageBody } from "./pages/PageBody";
import { DialogHost } from "./platformUi";
import { WeChatWorkspace } from "./WeChatWorkspace";

function LocaleGate(props: { children: ReactNode }) {
  return props.children;
}

/** 手机浏览器弹出键盘时，用可视区域高度托住整页，避免输入栏被挡住 */
function useVisualViewportFrame() {
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const vv = window.visualViewport;
      const height = Math.round(vv?.height ?? window.innerHeight);
      const top = Math.round(vv?.offsetTop ?? 0);
      root.style.setProperty("--app-vvh", `${height}px`);
      root.style.setProperty("--app-vv-top", `${top}px`);
      const keyboardOpen = window.innerHeight - height > 80 || top > 40;
      root.classList.toggle("keyboard-open", keyboardOpen);
    };
    apply();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", apply);
    vv?.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", apply);
    window.addEventListener("focusin", apply);
    window.addEventListener("focusout", apply);
    return () => {
      vv?.removeEventListener("resize", apply);
      vv?.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
      window.removeEventListener("focusin", apply);
      window.removeEventListener("focusout", apply);
      root.classList.remove("keyboard-open");
    };
  }, []);
}

function UpdateBar({ app }: { app: ReturnType<typeof useAppShell> }) {
  const notice = app.updateNotice;
  if (!notice) return null;
  const text =
    notice.phase === "working"
      ? t("正在下载 {version} 更新…", { version: notice.latest })
      : notice.phase === "failed"
        ? t("更新失败，请稍后重试")
        : [t("当前版本 {current}，发现新版本 {version}", { current: notice.current, version: notice.latest }), notice.notes]
            .filter(Boolean)
            .join(" · ");
  return (
    <div className={notice.force ? "update-bar force" : "update-bar"} role="status">
      <span>{text}</span>
      {notice.canInstall && notice.phase !== "working" ? (
        <button type="button" onClick={app.applyUpdate}>
          {t("立即更新")}
        </button>
      ) : null}
    </div>
  );
}

function ConnectionBar() {
  const notice = useConnectionNotice();
  if (!notice) return null;
  return (
    <div className="connection-bar" role="status">
      <span>{notice}</span>
      {openServerSettings ? (
        <button type="button" onClick={openServerSettings}>
          {t("服务器地址")}
        </button>
      ) : null}
    </div>
  );
}

function Shell() {
  const app = useAppShell();
  const locale = useLocale();
  const { session } = app;
  // 对客 AI 说话中途切语言时不能整页重建，否则麦和这一句都会断
  const liveAi = app.shell === "ai" || app.shell === "guest";

  let page: ReactNode;
  if (!session) {
    page =
      app.phase === "quick-logging-in" ? (
        <div className="web-shell" data-channel="web">
          <main style={{ padding: 24 }}>
            <p className="muted">{t("正在登录…")}</p>
          </main>
        </div>
      ) : (
        <LoginScreen onEnter={app.enter} initialError={app.quickError} brandIconUrl={app.brandIconUrl} />
      );
  } else if (app.shell === "wechat") {
    page = <WeChatWorkspace session={session} onLogout={app.logout} />;
  } else if (app.shell === "ai") {
    page = <AiSurfaceRouter session={session} onLogout={app.logout} />;
  } else if (app.shell === "guest") {
    page = <GuestAiSurface session={session} onLogout={app.logout} />;
  } else {
    const who = roleLabel(session.role);
    page = (
      <div className="web-shell" data-channel="web">
        <aside>
          <h1>{t("酒店服务平台")}</h1>
          <p className="who">
            {session.displayName}
            <br />
            {who}
          </p>
          {app.nav.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === app.page ? "active" : ""}
              onClick={() => app.setPage(item.id)}
            >
              {item.label}
            </button>
          ))}
          <button type="button" className="logout" onClick={app.logout}>
            {t("退出登录")}
          </button>
        </aside>
        <main>
          <header>
            <div>
              <div className="channel">{t("网页版")}</div>
              <h2>{app.pageTitle}</h2>
            </div>
            <span className="muted">{who}</span>
          </header>
          {app.entitlementReason ? <p className="error">{app.entitlementReason}</p> : null}
          {app.updateNotice?.force ? null : <PageBody blocks={app.blocks} session={session} />}
        </main>
      </div>
    );
  }

  const body = liveAi ? page : <LocaleGate key={locale}>{page}</LocaleGate>;
  return (
    <>
      <UpdateBar app={app} />
      {body}
    </>
  );
}

export function App() {
  const locale = useLocale();
  useVisualViewportFrame();
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t("酒店服务平台");
  }, [locale]);
  return (
    <HotelClientProvider client={hotelClient}>
      <ConnectionBar />
      <Shell />
      <DialogHost />
    </HotelClientProvider>
  );
}
