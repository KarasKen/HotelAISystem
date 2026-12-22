import { useEffect, type ReactNode } from "react";
import { HotelClientProvider, roleLabel, t, useAppShell, useLocale } from "@hotel/client-core";
import { AiSurfaceRouter } from "./AiSurfaceRouter";
import { hotelClient } from "./client";
import { GuestAiSurface } from "./GuestAiSurface";
import { LoginScreen } from "./LoginScreen";
import { PageBody } from "./pages/PageBody";
import { WeChatWorkspace } from "./WeChatWorkspace";

function LocaleGate(props: { children: ReactNode }) {
  return props.children;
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
        <LoginScreen onEnter={app.enter} initialError={app.quickError} />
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
          <PageBody blocks={app.blocks} session={session} />
        </main>
      </div>
    );
  }

  if (liveAi) return page;
  return <LocaleGate key={locale}>{page}</LocaleGate>;
}

export function App() {
  const locale = useLocale();
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t("酒店服务平台");
  }, [locale]);
  return (
    <HotelClientProvider client={hotelClient}>
      <Shell />
    </HotelClientProvider>
  );
}
