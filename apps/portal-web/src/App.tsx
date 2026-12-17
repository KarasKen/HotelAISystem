import { HotelClientProvider, roleLabel, useAppShell } from "@hotel/client-core";
import { AiSurfaceRouter } from "./AiSurfaceRouter";
import { hotelClient } from "./client";
import { GuestAiSurface } from "./GuestAiSurface";
import { LoginScreen } from "./LoginScreen";
import { PageBody } from "./pages/PageBody";
import { WeChatWorkspace } from "./WeChatWorkspace";

function Shell() {
  const app = useAppShell();
  const { session } = app;

  if (!session) {
    if (app.phase === "quick-logging-in") {
      return (
        <div className="web-shell" data-channel="web">
          <main style={{ padding: 24 }}>
            <p className="muted">正在登录…</p>
          </main>
        </div>
      );
    }
    return <LoginScreen onEnter={app.enter} initialError={app.quickError} />;
  }

  if (app.shell === "wechat") return <WeChatWorkspace session={session} onLogout={app.logout} />;
  if (app.shell === "ai") return <AiSurfaceRouter session={session} onLogout={app.logout} />;
  if (app.shell === "guest") return <GuestAiSurface session={session} onLogout={app.logout} />;

  const who = roleLabel(session.role);
  return (
    <div className="web-shell" data-channel="web">
      <aside>
        <h1>酒店服务平台</h1>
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
          退出登录
        </button>
      </aside>
      <main>
        <header>
          <div>
            <div className="channel">网页版</div>
            <h2>{app.pageTitle}</h2>
          </div>
          <span className="muted">{who}</span>
        </header>
        <PageBody blocks={app.blocks} session={session} />
      </main>
    </div>
  );
}

export function App() {
  return (
    <HotelClientProvider client={hotelClient}>
      <Shell />
    </HotelClientProvider>
  );
}
