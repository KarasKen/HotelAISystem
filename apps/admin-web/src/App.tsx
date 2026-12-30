import { useEffect, useState, type FormEvent } from "react";
import { HotelAccountsPage } from "./features/accounts/HotelAccountsPage";
import { TestWhitelistPage } from "./features/billing/TestWhitelistPage";
import { AppIconPage } from "./features/release/AppIconPage";
import { AppReleasePage } from "./features/release/AppReleasePage";
import { PlatformAccountsPage } from "./features/accounts/PlatformAccountsPage";
import { AvatarRulesPanel } from "./features/llm/AvatarRulesPanel";
import { LlmProvidersPage } from "./features/llm/LlmProvidersPage";
import { ChangePasswordPage } from "./features/security/ChangePasswordPage";
import { api, setAccessToken, setAuthLostHandler, setTokenRefreshHandler } from "./lib/client";
import {
  isPlatformRole,
  loadPlatformSession,
  savePlatformSession,
  type PlatformSession,
} from "./session";
import "./styles.css";

type LoginResponse = {
  tokens: { access_token: string; refresh_token: string };
  account: { id: string; display_name: string; role: string };
};

const ROLE_LABEL: Record<string, string> = {
  system_admin: "系统管理员",
  ops_admin: "运营管理员",
  sub_ops_admin: "子运营管理员",
};

type Page = "llm" | "accounts" | "hotels" | "profile" | "home" | "whitelist" | "release" | "icon";
const PAGE_KEY = "hotel_platform_page";

function readSavedPage(role?: string | null): Page {
  try {
    const raw = sessionStorage.getItem(PAGE_KEY);
    if (
      raw === "home" ||
      raw === "hotels" ||
      raw === "accounts" ||
      raw === "llm" ||
      raw === "profile" ||
      raw === "whitelist" ||
      raw === "release" ||
      raw === "icon"
    ) {
      if ((raw === "llm" || raw === "icon") && role !== "system_admin" && role !== "ops_admin") return "home";
      if ((raw === "whitelist" || raw === "release") && role !== "system_admin") return "home";
      return raw;
    }
  } catch {
    /* ignore */
  }
  return "home";
}

export function App() {
  const [session, setSession] = useState<PlatformSession | null>(() => loadPlatformSession());
  const [page, setPage] = useState<Page>(() => readSavedPage(loadPlatformSession()?.role));

  useEffect(() => {
    if (session) setAccessToken(session.accessToken);
    else setAccessToken(null);
  }, [session]);

  useEffect(() => {
    setAuthLostHandler(() => {
      savePlatformSession(null);
      setAccessToken(null);
      setSession(null);
    });
    setTokenRefreshHandler((accessToken) => {
      setSession((prev) => (prev ? { ...prev, accessToken } : prev));
    });
    return () => {
      setAuthLostHandler(null);
      setTokenRefreshHandler(null);
    };
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(PAGE_KEY, page);
    } catch {
      /* ignore */
    }
  }, [page]);

  function enter(next: PlatformSession) {
    savePlatformSession(next);
    setAccessToken(next.accessToken);
    setSession(next);
    setPage("home");
  }

  function logout() {
    savePlatformSession(null);
    setAccessToken(null);
    setSession(null);
    try {
      sessionStorage.removeItem(PAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  if (!session) return <LoginScreen onEnter={enter} />;

  const canLlm = session.role === "system_admin" || session.role === "ops_admin";

  return (
    <div className="shell">
      <aside className="rail">
        <h1>平台工作台</h1>
        <div className="who">
          {session.displayName}
          <br />
          {ROLE_LABEL[session.role] ?? session.role}
        </div>
        <button type="button" className={page === "home" ? "active" : ""} onClick={() => setPage("home")}>
          工作台
        </button>
        <button
          type="button"
          className={page === "hotels" ? "active" : ""}
          onClick={() => setPage("hotels")}
        >
          酒店账号
        </button>
        <button
          type="button"
          className={page === "accounts" ? "active" : ""}
          onClick={() => setPage("accounts")}
        >
          平台账号
        </button>
        {canLlm ? (
          <button type="button" className={page === "llm" ? "active" : ""} onClick={() => setPage("llm")}>
            大模型配置
          </button>
        ) : null}
        {session.role === "system_admin" ? (
          <button
            type="button"
            className={page === "whitelist" ? "active" : ""}
            onClick={() => setPage("whitelist")}
          >
            测试白名单
          </button>
        ) : null}
        {session.role === "system_admin" || session.role === "ops_admin" ? (
          <button type="button" className={page === "icon" ? "active" : ""} onClick={() => setPage("icon")}>
            App 图标
          </button>
        ) : null}
        {session.role === "system_admin" ? (
          <button type="button" className={page === "release" ? "active" : ""} onClick={() => setPage("release")}>
            发布安装包
          </button>
        ) : null}
        <button
          type="button"
          className={page === "profile" ? "active" : ""}
          onClick={() => setPage("profile")}
        >
          个人设置
        </button>
        <button type="button" className="logout" onClick={logout}>
          退出登录
        </button>
      </aside>
      <main className="main">
        {page === "home" ? (
          <HomePage
            session={session}
            onOpenLlm={() => setPage("llm")}
            onOpenAccounts={() => setPage("accounts")}
            onOpenHotels={() => setPage("hotels")}
            onOpenProfile={() => setPage("profile")}
            onOpenWhitelist={() => setPage("whitelist")}
            onOpenIcon={() => setPage("icon")}
          />
        ) : null}
        {page === "hotels" ? <HotelAccountsPage /> : null}
        {page === "accounts" ? <PlatformAccountsPage session={session} /> : null}
        {page === "llm" && canLlm ? <LlmProvidersPage /> : null}
        {page === "llm" && canLlm ? <AvatarRulesPanel /> : null}
        {page === "whitelist" && session.role === "system_admin" ? <TestWhitelistPage /> : null}
        {page === "icon" && (session.role === "system_admin" || session.role === "ops_admin") ? <AppIconPage /> : null}
        {page === "release" && session.role === "system_admin" ? <AppReleasePage /> : null}
        {page === "profile" ? <ChangePasswordPage session={session} /> : null}
      </main>
    </div>
  );
}

function HomePage(props: {
  session: PlatformSession;
  onOpenLlm: () => void;
  onOpenAccounts: () => void;
  onOpenHotels: () => void;
  onOpenProfile: () => void;
  onOpenWhitelist: () => void;
  onOpenIcon: () => void;
}) {
  const canLlm = props.session.role === "system_admin" || props.session.role === "ops_admin";
  const canWhitelist = props.session.role === "system_admin";
  const canIcon = canLlm;
  return (
    <section className="panel">
      <h2>你好，{props.session.displayName}</h2>
      <p className="muted">
        这里是平台工作人员入口。可查看全部酒店账号、管理运营账号；系统管理员和运营管理员还可配置火山方舟等大模型。
      </p>
      <div className="row">
        <button type="button" onClick={props.onOpenHotels}>
          打开酒店账号
        </button>
        <button type="button" className="secondary" onClick={props.onOpenAccounts}>
          打开平台账号
        </button>
        {canLlm ? (
          <button type="button" className="secondary" onClick={props.onOpenLlm}>
            打开大模型配置
          </button>
        ) : null}
        <button type="button" className="secondary" onClick={props.onOpenProfile}>
          个人设置
        </button>
        {canIcon ? (
          <button type="button" className="secondary" onClick={props.onOpenIcon}>
            App 图标
          </button>
        ) : null}
        {canWhitelist ? (
          <button type="button" className="secondary" onClick={props.onOpenWhitelist}>
            测试白名单
          </button>
        ) : null}
      </div>
      {!canLlm ? (
        <p className="muted">当前身份是子运营管理员，暂不开放大模型密钥配置。</p>
      ) : null}
    </section>
  );
}

function LoginScreen(props: { onEnter: (session: PlatformSession) => void }) {
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.request<LoginResponse>("POST", "/v1/auth/login", {
        auth: "none",
        body: {
          login_name: loginName.trim(),
          password,
          // 平台工作台入口：服务端只在平台账号里认，酒店账号从这里登不进来
          client: "platform",
        },
      });
      if (!isPlatformRole(res.account.role)) {
        throw new Error("这个入口只给系统管理员和运营人员使用");
      }
      props.onEnter({
        accessToken: res.tokens.access_token,
        refreshToken: res.tokens.refresh_token,
        role: res.account.role,
        displayName: res.account.display_name,
        accountId: res.account.id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <h1>平台工作台</h1>
        <p>系统管理员和运营人员在这里登录，配置大模型和平台能力。</p>
        <label>
          登录账号
          <input value={loginName} onChange={(event) => setLoginName(event.target.value)} autoComplete="username" />
        </label>
        <label>
          密码
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={busy}>
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
    </div>
  );
}
