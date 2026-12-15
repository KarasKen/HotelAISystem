import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, rememberPortalAuth } from "./api";
import { defaultPage, navForRole, ROLE_LABEL } from "./roles";
import { loadSession, saveSession, type Session } from "./session";
import { BroadcastAiSurface } from "./BroadcastAiSurface";
import { GuestAiSurface } from "./GuestAiSurface";
import { WeChatWorkspace, usesWeChatShell } from "./WeChatWorkspace";

type LoginResponse = {
  tokens: { access_token: string; refresh_token: string };
  principal: {
    account_id: string;
    hotel_owner_id: string | null;
    hotel_id: string | null;
    branch_id: string | null;
    role: string;
  };
  account: { id: string; display_name: string; role: string };
};

type GuestBindResponse = {
  access_token: string;
  refresh_token: string;
  guest_account_id: string;
  hotel_id: string;
  branch_id: string;
  stay_id: string;
  room_id: string;
};

function readQuickParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

export function App() {
  const quickAccount = readQuickParam("quick_account");
  const [session, setSession] = useState<Session | null>(() => {
    if (quickAccount) return null;
    const saved = loadSession();
    if (saved) rememberPortalAuth(saved);
    return saved;
  });
  const [page, setPage] = useState(() => defaultPage(loadSession()?.role ?? "guest"));
  const [quickError, setQuickError] = useState<string | null>(null);

  function enter(next: Session) {
    rememberPortalAuth(next);
    saveSession(next);
    setSession(next);
    setPage(defaultPage(next.role));
  }

  function logout() {
    rememberPortalAuth(null);
    saveSession(null);
    setSession(null);
  }

  useEffect(() => {
    if (!quickAccount) return;
    let cancelled = false;
    api<LoginResponse>("/v1/auth/quick-login", {
      method: "POST",
      body: { account_id: quickAccount },
    })
      .then((res) => {
        if (cancelled) return;
        enter(sessionFromLogin(res));
      })
      .catch((err: unknown) => {
        if (!cancelled) setQuickError(err instanceof Error ? err.message : "快速登录失败");
      });
    return () => {
      cancelled = true;
    };
  }, [quickAccount]);

  useEffect(() => {
    function onRefresh(event: Event) {
      const next = (event as CustomEvent<Session>).detail;
      if (next) {
        rememberPortalAuth(next);
        setSession(next);
      }
    }
    function onCleared() {
      rememberPortalAuth(null);
      setSession(null);
    }
    window.addEventListener("hotel-session-refreshed", onRefresh);
    window.addEventListener("hotel-session-cleared", onCleared);
    return () => {
      window.removeEventListener("hotel-session-refreshed", onRefresh);
      window.removeEventListener("hotel-session-cleared", onCleared);
    };
  }, []);

  if (!session) {
    if (quickAccount && !quickError) {
      return (
        <div className="web-shell" data-channel="web">
          <main style={{ padding: 24 }}>
            <p className="muted">正在登录…</p>
          </main>
        </div>
      );
    }
    if (quickError) {
      return (
        <div className="web-shell" data-channel="web">
          <main style={{ padding: 24 }}>
            <p className="error">{quickError}</p>
          </main>
        </div>
      );
    }
    return <LoginScreen onEnter={enter} />;
  }

  if (usesWeChatShell(session.role)) {
    return <WeChatWorkspace session={session} onLogout={logout} />;
  }

  if (session.role === "ai") {
    return <AiSurfaceRouter session={session} onLogout={logout} />;
  }
  if (session.role === "guest") {
    return <GuestAiSurface session={session} onLogout={logout} />;
  }

  const items = navForRole(session.role);
  const current = items.some((item) => item.id === page) ? page : defaultPage(session.role);

  return (
    <div className="web-shell" data-channel="web">
      <aside>
        <h1>酒店服务平台</h1>
        <p className="who">
          {session.displayName}
          <br />
          {ROLE_LABEL[session.role] ?? session.role}
        </p>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === current ? "active" : ""}
            onClick={() => setPage(item.id)}
          >
            {item.label}
          </button>
        ))}
        <button type="button" className="logout" onClick={logout}>
          退出登录
        </button>
      </aside>
      <main>
        <header>
          <div>
            <div className="channel">网页版</div>
            <h2>{items.find((item) => item.id === current)?.label ?? "工作台"}</h2>
          </div>
          <span className="muted">{ROLE_LABEL[session.role] ?? session.role}</span>
        </header>
        <PageBody page={current} session={session} />
      </main>
    </div>
  );
}

function sessionFromLogin(res: LoginResponse): Session {
  return {
    accessToken: res.tokens.access_token,
    refreshToken: res.tokens.refresh_token,
    role: res.account.role,
    displayName: res.account.display_name,
    accountId: res.account.id,
    hotelId: res.principal.hotel_id,
    branchId: res.principal.branch_id,
    hotelOwnerId: res.principal.hotel_owner_id,
    kind: "account",
  };
}

function AiSurfaceRouter(props: { session: Session; onLogout: () => void }) {
  const [kind, setKind] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | undefined>(props.session.roomId);
  const [stayOpen, setStayOpen] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      try {
        const profile = await api<{
          kind?: string;
          room_id?: string | null;
          stay_open?: boolean;
        } | null>("/v1/ai/me", { token: props.session.accessToken });
        if (cancelled) return;
        if (!profile?.kind) {
          // 未拿到 AI 画像时不要当成「客房未开放」，避免串 token 时全员灰显
          return;
        }
        setKind(profile.kind);
        if (profile.room_id) setRoomId(profile.room_id);
        setStayOpen(profile.kind !== "room" ? true : Boolean(profile.stay_open));
      } catch {
        // 保持上一态，避免瞬时失败把播报/前台 AI 打成「客房未开放」
      }
    }
    void loadProfile();
    // 开房/退房后尽快同步 stay_open，以便对客页复位语音输入
    const timer = window.setInterval(() => {
      void loadProfile();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [props.session.accessToken]);

  if (!kind) {
    return (
      <div className="guest-ai-shell">
        <p className="muted">正在识别 AI 类型…</p>
      </div>
    );
  }
  if (kind === "broadcast") {
    return <BroadcastAiSurface session={props.session} onLogout={props.onLogout} />;
  }
  const session =
    roomId && roomId !== props.session.roomId
      ? { ...props.session, roomId }
      : props.session;
  return (
    <GuestAiSurface
      session={session}
      onLogout={props.onLogout}
      aiKind={kind}
      stayOpen={stayOpen}
    />
  );
}

function LoginScreen(props: { onEnter: (session: Session) => void }) {
  const [mode, setMode] = useState<"account" | "register" | "guest">("account");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [hotelPublicId, setHotelPublicId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [hotelName, setHotelName] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submitAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: { login_name: string; password: string; hotel_id?: string } = {
        login_name: loginName.trim(),
        password,
      };
      if (hotelPublicId.trim()) body.hotel_id = hotelPublicId.trim();
      const res = await api<LoginResponse>("/v1/auth/login", {
        method: "POST",
        body,
      });
      props.onEnter(sessionFromLogin(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }

  async function submitRegister(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    if (password !== confirm) {
      setError("两次输入的密码不一致");
      setBusy(false);
      return;
    }
    try {
      const body: {
        login_name: string;
        password: string;
        display_name?: string;
        hotel_display_name?: string;
      } = {
        login_name: loginName.trim(),
        password,
      };
      if (displayName.trim()) body.display_name = displayName.trim();
      if (hotelName.trim()) body.hotel_display_name = hotelName.trim();
      const res = await api<LoginResponse>("/v1/auth/register", {
        method: "POST",
        body,
      });
      props.onEnter(sessionFromLogin(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败");
    } finally {
      setBusy(false);
    }
  }

  async function submitGuest(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<GuestBindResponse>("/v1/guest-bindings/consume", {
        method: "POST",
        body: { code: code.trim(), guest_label: label.trim() || undefined },
      });
      props.onEnter({
        accessToken: res.access_token,
        refreshToken: res.refresh_token,
        role: "guest",
        displayName: label.trim() || "旅客",
        accountId: res.guest_account_id,
        hotelId: res.hotel_id,
        branchId: res.branch_id,
        hotelOwnerId: null,
        kind: "guest",
        stayId: res.stay_id,
        roomId: res.room_id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "绑定失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page" data-channel="web">
      <div className="login-card">
        <div className="login-brand">
          <div className="channel">网页版</div>
          <h1>酒店服务平台</h1>
          <p>所有角色使用同一个入口登录。系统按账号身份打开对应权限的页面。</p>
        </div>
        <div className="login-form">
          <div className="tabs">
            <button type="button" className={mode === "account" ? "active" : ""} onClick={() => setMode("account")}>
              账号登录
            </button>
            <button type="button" className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>
              注册酒店账号
            </button>
            <button type="button" className={mode === "guest" ? "active" : ""} onClick={() => setMode("guest")}>
              旅客入住码
            </button>
          </div>
          {mode === "account" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={submitAccount}>
              <label>
                <span className="field-title">账号 <span className="req">必填</span></span>
                <input value={loginName} onChange={(e) => setLoginName(e.target.value)} autoComplete="username" required />
              </label>
              <label>
                <span className="field-title">密码 <span className="req">必填</span></span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
              <label>
                <span className="field-title">酒店 ID <span className="opt">经理、服务员、AI 必填</span></span>
                <input
                  value={hotelPublicId}
                  onChange={(e) => setHotelPublicId(e.target.value)}
                  autoComplete="off"
                  placeholder="酒店经理、服务员和 AI 账号填写"
                />
              </label>
              <button type="submit" disabled={busy}>
                {busy ? "登录中…" : "登录"}
              </button>
              <p className="hint">酒店老板和平台账号不用填写酒店 ID。酒店 ID 由系统分配，酒店账号可在组织与账号里查看。</p>
            </form>
          ) : mode === "register" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={submitRegister}>
              <p className="hint">注册只创建酒店老板账号。酒店经理、服务员和 AI 账号不能在这里注册，由酒店内部生成。注册成功后，系统会分配酒店 ID，生成后不能修改。</p>
              <label>
                <span className="field-title">登录账号 <span className="req">必填</span></span>
                <input value={loginName} onChange={(e) => setLoginName(e.target.value)} autoComplete="username" required />
              </label>
              <label>
                <span className="field-title">密码 <span className="req">必填</span></span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label>
                <span className="field-title">确认密码 <span className="req">必填</span></span>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label>
                <span className="field-title">老板姓名 <span className="opt">可选，可稍后在账号设置里填写</span></span>
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </label>
              <label>
                <span className="field-title">酒店名称 <span className="opt">可选，可稍后在账号设置里填写</span></span>
                <input value={hotelName} onChange={(e) => setHotelName(e.target.value)} />
              </label>
              <button type="submit" disabled={busy}>
                {busy ? "注册中…" : "注册并进入"}
              </button>
            </form>
          ) : (
            <form className="login-form" style={{ padding: 0 }} onSubmit={submitGuest}>
              <label>
                <span className="field-title">一次性入住码 <span className="req">必填</span></span>
                <input value={code} onChange={(e) => setCode(e.target.value)} required />
              </label>
              <label>
                <span className="field-title">称呼 <span className="opt">可选</span></span>
                <input value={label} onChange={(e) => setLabel(e.target.value)} />
              </label>
              <button type="submit" disabled={busy}>
                {busy ? "绑定中…" : "进入客房服务"}
              </button>
            </form>
          )}
          {error ? <p className="error">{error}</p> : null}
          <p className="hint">酒店老板、平台账号、酒店经理、服务员和客房 AI 使用账号登录；住店旅客使用入住码。</p>
        </div>
      </div>
    </div>
  );
}

function PageBody(props: { page: string; session: Session }) {
  switch (props.page) {
    case "org":
      return <OrgPage session={props.session} />;
    case "rooms":
      return <RoomsPage session={props.session} />;
    case "config":
      return (
        <section className="panel">
          <h2>服务目录 / 知识 / AI 配置</h2>
          <p>在此维护本权限范围内已发布的服务、知识和 AI 配置。草稿发布后才会进入运行快照。</p>
        </section>
      );
    case "finance":
      return <FinancePage session={props.session} />;
    case "llm":
      return <LlmPage session={props.session} />;
    case "profile":
    case "security":
      return <PersonalSettingsPanel session={props.session} />;
    case "audit":
      return <AuditPage session={props.session} />;
    case "tasks":
    case "workbench":
    case "home":
      return (
        <>
          {(props.page === "workbench" || props.page === "home") && <HomePage session={props.session} />}
          <TasksPage session={props.session} />
          {(props.session.role === "hotel_owner" || props.session.role === "branch_admin") &&
            props.page === "workbench" && <ChatPage session={props.session} />}
        </>
      );
    case "chat":
      return <ChatPage session={props.session} />;
    case "pad":
      return <PadPage session={props.session} />;
    case "guest":
      return <GuestPage session={props.session} />;
    default:
      return <HomePage session={props.session} />;
  }
}

export function PersonalSettingsPanel(props: {
  session: Session;
  onBack?: () => void;
  initialView?: "menu" | "password";
}) {
  return (
    <>
      <section className="panel">
        {props.onBack ? (
          <button type="button" className="linkish" onClick={props.onBack}>
            ← 返回设置
          </button>
        ) : null}
        <h2>个人设置</h2>
        <p className="muted">
          {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
        </p>
      </section>
      <ChangePasswordPanel session={props.session} />
    </>
  );
}

export function ChangePasswordPanel(props: {
  session: Session;
  onBack?: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (props.session.kind === "guest") {
    return (
      <section className="panel">
        <h2>修改密码</h2>
        <p className="muted">旅客入住码登录没有登录密码，无需修改。</p>
      </section>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword.length < 6) {
      setError("新密码至少 6 位");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    try {
      await api("/v1/auth/change-password", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          current_password: currentPassword,
          new_password: newPassword,
          ...(props.session.refreshToken
            ? { refresh_token: props.session.refreshToken }
            : {}),
        },
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("密码已更新。其他设备上的登录已失效，本机可继续使用。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      {props.onBack ? (
        <button type="button" className="linkish" onClick={props.onBack}>
          ← 返回个人设置
        </button>
      ) : null}
      <h2>修改密码</h2>
      <p className="muted">请输入当前密码和新密码。修改成功后，其他设备需要重新登录。</p>
      <form className="form-grid" onSubmit={(event) => void submit(event)}>
        <label>
          当前密码
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <label>
          新密码
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            minLength={6}
            required
          />
        </label>
        <label>
          确认新密码
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            minLength={6}
            required
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        {message ? <p className="muted">{message}</p> : null}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "提交中…" : "保存新密码"}
        </button>
      </form>
    </section>
  );
}

export function HomePage(props: { session: Session }) {
  const [hotelPublicId, setHotelPublicId] = useState<string | null>(null);

  useEffect(() => {
    if (props.session.role !== "hotel_owner") return;
    api<{
      items: Array<{ hotel_id: string; public_hotel_id: string | null }>;
    }>("/v1/organization/hotel-profile", { token: props.session.accessToken })
      .then((profile) => {
        const current = profile.items.find((item) => item.hotel_id === props.session.hotelId) ?? profile.items[0];
        setHotelPublicId(current?.public_hotel_id ?? null);
      })
      .catch(() => setHotelPublicId(null));
  }, [props.session.accessToken, props.session.hotelId, props.session.role]);

  return (
    <section className="panel">
      <h2>你好，{props.session.displayName}</h2>
      <p>
        当前身份：{ROLE_LABEL[props.session.role] ?? props.session.role}。消息、通讯录和任务按这个身份的可见范围展示。
      </p>
      {props.session.role === "hotel_owner" && hotelPublicId ? (
        <p>
          酒店 ID：<strong className="hotel-id">{hotelPublicId.toUpperCase()}</strong>
          <span className="muted"> 由系统分配，生成后不能修改。酒店经理、服务员和 AI 账号登录时使用。</span>
        </p>
      ) : null}
    </section>
  );
}

function useLoad<T>(loader: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loader()
      .then((value) => {
        if (!cancelled) {
          setData(value);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // The caller passes the values that should retrigger loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading };
}

export function OrgPage(props: { session: Session; activeRegion?: string }) {
  const isPlatform =
    props.session.role === "system_admin" ||
    props.session.role === "ops_admin" ||
    props.session.role === "sub_ops_admin";
  if (isPlatform) {
    return (
      <>
        <HotelAccountsPanel session={props.session} />
        <PlatformAccountsPanel session={props.session} />
      </>
    );
  }
  return <HotelOrgPanel session={props.session} activeRegion={props.activeRegion ?? "all"} />;
}

type HotelAccountRow = {
  id: string;
  display_name: string;
  login_name: string | null;
  role: string;
  status: string;
  hotel_display_name: string | null;
  public_hotel_id: string | null;
  branch_display_name: string | null;
  owner_org_display_name: string | null;
};

function HotelAccountsPanel(props: { session: Session }) {
  const [items, setItems] = useState<HotelAccountRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api<{ items: HotelAccountRow[] }>("/v1/organization/hotel-accounts", {
      token: props.session.accessToken,
    })
      .then((res) => {
        setItems(res.items);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "加载失败"))
      .finally(() => setLoading(false));
  }, [props.session.accessToken]);

  return (
    <section className="panel">
      <h2>酒店账号</h2>
      <p className="muted">全部酒店老板及其下属经理、服务员、AI 账号。</p>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {!loading && !error ? (
        <table>
          <thead>
            <tr>
              <th>姓名</th>
              <th>登录账号</th>
              <th>角色</th>
              <th>酒店</th>
              <th>酒店 ID</th>
              <th>分店</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.display_name}</td>
                <td>{item.login_name ?? "—"}</td>
                <td>{ROLE_LABEL[item.role] ?? item.role}</td>
                <td>{item.hotel_display_name ?? item.owner_org_display_name ?? "—"}</td>
                <td>{item.public_hotel_id ? item.public_hotel_id.toUpperCase() : "—"}</td>
                <td>{item.branch_display_name ?? "—"}</td>
                <td>{item.status}</td>
              </tr>
            ))}
            {items.length === 0 ? (
              <tr>
                <td colSpan={7}>暂无酒店账号</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function HotelOrgPanel(props: { session: Session; activeRegion?: string }) {
  const [hub, setHub] = useState<"menu" | "create" | "list">("menu");
  const region = props.activeRegion ?? "all";
  const ownerInBranch =
    props.session.role === "hotel_owner" && region !== "all";
  const createHint =
    props.session.role === "branch_admin" || ownerInBranch
      ? "生成服务员 / 前台 / AI"
      : props.session.role === "hotel_owner"
        ? "生成酒店经理"
        : "生成账号";

  if (hub === "create") {
    return (
      <>
        <button type="button" className="linkish" onClick={() => setHub("menu")}>
          ← 返回组织与账号
        </button>
        {props.session.role === "hotel_owner" && !ownerInBranch ? (
          <HotelSetup session={props.session} onChanged={() => undefined} />
        ) : null}
        {ownerInBranch ? (
          <BranchAccountCreate
            session={props.session}
            onChanged={() => undefined}
            allowOwnerBranchCreate
            branchIdOverride={region}
          />
        ) : null}
        {props.session.role === "branch_admin" ? (
          <BranchAccountCreate session={props.session} onChanged={() => undefined} />
        ) : null}
      </>
    );
  }

  if (hub === "list") {
    return (
      <HotelManagedAccountList
        session={props.session}
        onBack={() => setHub("menu")}
        branchIdFilter={ownerInBranch ? region : undefined}
      />
    );
  }

  return (
    <section className="panel">
      <h2>组织与账号</h2>
      <p className="muted">
        {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
        {ownerInBranch ? " · 分店模式" : props.session.role === "hotel_owner" ? " · 全局" : ""}
      </p>
      <div className="settings-menu">
        <button type="button" className="settings-item" onClick={() => setHub("list")}>
          <span>
            <strong>账号列表</strong>
            <br />
            <span className="muted">
              {ownerInBranch ? "本分店账号 · 删除 · 重置" : "删除 · 重置密码 · 重置账号"}
            </span>
          </span>
          <span className="muted">›</span>
        </button>
        <button type="button" className="settings-item" onClick={() => setHub("create")}>
          <span>
            <strong>生成账号</strong>
            <br />
            <span className="muted">{createHint}</span>
          </span>
          <span className="muted">›</span>
        </button>
      </div>
    </section>
  );
}

type ManagedHotelAccount = {
  id: string;
  display_name: string;
  login_name?: string | null;
  role: string;
  status: string;
  branch_display_name?: string | null;
  can_reset_password?: boolean;
  can_reset_credentials?: boolean;
  can_delete?: boolean;
  cascade_delete?: boolean;
};

const HOTEL_ACCOUNT_PAGE_SIZE = 8;
const HOTEL_ROLE_RANK: Record<string, number> = {
  hotel_owner: 0,
  branch_admin: 1,
  front_desk: 2,
  staff: 3,
  ai: 4,
};

function hotelAccountGroupKey(item: ManagedHotelAccount): string {
  return item.branch_display_name?.trim() || (item.role === "hotel_owner" ? "酒店本部" : "未分店");
}

function hotelAvatarText(name: string): string {
  return name.trim().slice(0, 1) || "账";
}

function HotelManagedAccountList(props: {
  session: Session;
  onBack: () => void;
  /** 老板分店模式：只列该分店 */
  branchIdFilter?: string;
}) {
  const [items, setItems] = useState<ManagedHotelAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  async function reload() {
    try {
      const data = await api<{ items: ManagedHotelAccount[] }>("/v1/organization/accounts", {
        token: props.session.accessToken,
        query: {
          hotel_id: props.session.hotelId,
          ...(props.branchIdFilter ? { branch_id: props.branchIdFilter } : {}),
        },
      });
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }

  useEffect(() => {
    void reload();
  }, [props.session.accessToken, props.session.hotelId, props.branchIdFilter]);

  useEffect(() => {
    setPage(1);
    setPageInput("1");
  }, [query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = q
      ? items.filter((item) =>
          [
            item.display_name,
            item.login_name ?? "",
            ROLE_LABEL[item.role] ?? item.role,
            item.branch_display_name ?? "",
            item.status,
          ]
            .join(" ")
            .toLowerCase()
            .includes(q),
        )
      : items;
    return rows.slice().sort((a, b) => {
      const ga = hotelAccountGroupKey(a);
      const gb = hotelAccountGroupKey(b);
      if (ga !== gb) return ga.localeCompare(gb, "zh-CN");
      const ra = HOTEL_ROLE_RANK[a.role] ?? 9;
      const rb = HOTEL_ROLE_RANK[b.role] ?? 9;
      if (ra !== rb) return ra - rb;
      return a.display_name.localeCompare(b.display_name, "zh-CN");
    });
  }, [items, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / HOTEL_ACCOUNT_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (currentPage - 1) * HOTEL_ACCOUNT_PAGE_SIZE,
    currentPage * HOTEL_ACCOUNT_PAGE_SIZE,
  );

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  function goToPage(raw: string) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setPageInput(String(currentPage));
      return;
    }
    const next = Math.min(totalPages, Math.max(1, parsed));
    setPage(next);
    setPageInput(String(next));
  }
  const groups = useMemo(() => {
    const map = new Map<string, ManagedHotelAccount[]>();
    for (const item of pageItems) {
      const key = hotelAccountGroupKey(item);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [pageItems]);

  async function resetPassword(row: ManagedHotelAccount) {
    const next = window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
    if (!next) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api(`/v1/organization/accounts/${row.id}/reset-password`, {
        method: "POST",
        token: props.session.accessToken,
        body: { password: next },
      });
      setMessage(`已重置 ${row.display_name} 的密码`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setBusy(false);
    }
  }

  async function resetCredentials(row: ManagedHotelAccount) {
    const login = window.prompt(`为「${row.display_name}」设置新的登录账号`, row.login_name ?? "");
    if (!login) return;
    const password = window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
    if (!password) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api(`/v1/organization/accounts/${row.id}/reset-credentials`, {
        method: "POST",
        token: props.session.accessToken,
        body: { login_name: login.trim(), password },
      });
      setMessage(`已重置 ${row.display_name} 的登录账号和密码`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置账号失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeAccount(row: ManagedHotelAccount) {
    if (!window.confirm(`确认删除「${row.display_name}」？`)) return;
    if (!window.confirm(`再次确认：删除后不可恢复。确定删除「${row.display_name}」？`)) return;
    let confirmCascade = false;
    if (row.role === "branch_admin" || row.cascade_delete) {
      if (
        !window.confirm(
          `最后确认：删除酒店经理「${row.display_name}」将同时删除其下所有服务员和 AI 账号。是否继续？`,
        )
      ) {
        return;
      }
      confirmCascade = true;
    }
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await api<{ cascaded_count?: number }>(`/v1/organization/accounts/${row.id}/delete`, {
        method: "POST",
        token: props.session.accessToken,
        body: { confirm_cascade: confirmCascade },
      });
      setMessage(
        res.cascaded_count
          ? `已删除 ${row.display_name}，并级联删除 ${res.cascaded_count} 个下级账号`
          : `已删除 ${row.display_name}`,
      );
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <button type="button" className="linkish" onClick={props.onBack}>
        ← 返回组织与账号
      </button>
      <h2>账号列表</h2>
      <p className="muted">
        {props.branchIdFilter
          ? "当前分店模式下仅显示本分店账号，可搜索、翻页并管理。"
          : "按分店归类，可搜索、翻页，并管理下级账号。"}
      </p>
      {props.session.role === "branch_admin" ? (
        <p className="muted">仅显示本分店且由当前管理员创建的账号。</p>
      ) : null}
      <label>
        搜索
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="姓名 / 登录账号 / 分店 / 角色"
        />
      </label>
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}
      <div className="account-groups">
        {groups.map(([group, rows]) => {
          const closed = collapsed[group] === true;
          return (
            <div key={group} className="account-group">
              <button
                type="button"
                className="account-group-head"
                onClick={() => setCollapsed((prev) => ({ ...prev, [group]: !closed }))}
              >
                <strong>
                  {closed ? "▸" : "▾"} {group}
                </strong>
                <span className="muted">{rows.length} 人</span>
              </button>
              {closed
                ? null
                : rows.map((item) => (
                    <div key={item.id} className="account-row">
                      <div className="account-main">
                        <span className="account-avatar">{hotelAvatarText(item.display_name)}</span>
                        <div>
                          <strong>
                            {item.display_name} · {ROLE_LABEL[item.role] ?? item.role}
                          </strong>
                          <p className="muted">
                            {item.login_name ?? "—"} · {item.status}
                          </p>
                        </div>
                      </div>
                      <div className="action-strip">
                        {item.can_reset_password ? (
                          <button
                            type="button"
                            className="action-chip"
                            disabled={busy}
                            onClick={() => void resetPassword(item)}
                          >
                            重置密码
                          </button>
                        ) : null}
                        {item.can_reset_credentials ? (
                          <button
                            type="button"
                            className="action-chip"
                            disabled={busy}
                            onClick={() => void resetCredentials(item)}
                          >
                            重置账号
                          </button>
                        ) : null}
                        {item.can_delete ? (
                          <button
                            type="button"
                            className="action-chip danger"
                            disabled={busy}
                            onClick={() => void removeAccount(item)}
                          >
                            删除
                          </button>
                        ) : null}
                        {!item.can_reset_password &&
                        !item.can_reset_credentials &&
                        !item.can_delete ? (
                          <span className="muted">当前账号</span>
                        ) : null}
                      </div>
                    </div>
                  ))}
            </div>
          );
        })}
        {filtered.length === 0 ? <p className="muted">没有匹配的账号</p> : null}
      </div>
      {filtered.length > 0 ? (
        <div className="pager">
          <button
            type="button"
            className="linkish"
            disabled={currentPage <= 1}
            onClick={() => setPage((n) => Math.max(1, n - 1))}
          >
            上一页
          </button>
          <div className="pager-jump">
            <label className="pager-jump-label">
              第
              <input
                className="pager-input"
                type="number"
                min={1}
                max={totalPages}
                value={pageInput}
                onChange={(event) => setPageInput(event.target.value)}
                onBlur={() => goToPage(pageInput)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    goToPage(pageInput);
                  }
                }}
                aria-label="跳转到页码"
              />
              / {totalPages} 页
            </label>
            <button type="button" className="linkish" onClick={() => goToPage(pageInput)}>
              跳转
            </button>
            <span className="muted">共 {filtered.length} 人</span>
          </div>
          <button
            type="button"
            className="linkish"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((n) => Math.min(totalPages, n + 1))}
          >
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}

type PlatformAccountRow = {
  id: string;
  display_name: string;
  login_name: string | null;
  role: string;
  status: string;
  can_reset_password: boolean;
  can_reset_login: boolean;
  can_delete: boolean;
};

function PlatformAccountsPanel(props: { session: Session }) {
  const [items, setItems] = useState<PlatformAccountRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const createRole = props.session.role === "system_admin" ? "ops_admin" : "sub_ops_admin";
  const canCreate =
    props.session.role === "system_admin" || props.session.role === "ops_admin";

  async function reload() {
    try {
      const res = await api<{ items: PlatformAccountRow[] }>("/v1/organization/platform-accounts", {
        token: props.session.accessToken,
      });
      setItems(res.items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }

  useEffect(() => {
    void reload();
  }, [props.session.accessToken]);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api("/v1/organization/platform-accounts", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          display_name: displayName.trim(),
          login_name: loginName.trim(),
          password,
          role: createRole,
        },
      });
      setDisplayName("");
      setLoginName("");
      setPassword("");
      setMessage(createRole === "ops_admin" ? "运营管理员已创建" : "子运营管理员已创建");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(row: PlatformAccountRow) {
    const next = window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
    if (!next) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api(`/v1/organization/platform-accounts/${row.id}/reset-password`, {
        method: "POST",
        token: props.session.accessToken,
        body: { password: next },
      });
      setMessage(`已重置 ${row.display_name} 的密码`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setBusy(false);
    }
  }

  async function resetLogin(row: PlatformAccountRow) {
    const next = window.prompt(`为「${row.display_name}」设置新的登录账号`, row.login_name ?? "");
    if (!next) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api(`/v1/organization/platform-accounts/${row.id}/reset-login`, {
        method: "POST",
        token: props.session.accessToken,
        body: { login_name: next.trim() },
      });
      setMessage(`已重置 ${row.display_name} 的登录账号`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置账号失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeAccount(row: PlatformAccountRow) {
    if (!window.confirm(`确认删除「${row.display_name}」？`)) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api(`/v1/organization/platform-accounts/${row.id}`, {
        method: "DELETE",
        token: props.session.accessToken,
      });
      setMessage(`已删除 ${row.display_name}`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>平台账号</h2>
      <p className="muted">
        {props.session.role === "system_admin"
          ? "可创建运营管理员，并重置其密码与登录账号。"
          : props.session.role === "ops_admin"
            ? "可创建自己的子运营管理员，并重置密码或删除。"
            : "子运营不能新增子运营，也不能修改上级账号。"}
      </p>
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}
      {canCreate ? (
        <form className="form-grid" onSubmit={(event) => void createAccount(event)}>
          <h3>新建{createRole === "ops_admin" ? "运营管理员" : "子运营管理员"}</h3>
          <label>
            姓名
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </label>
          <label>
            登录账号
            <input value={loginName} onChange={(e) => setLoginName(e.target.value)} required />
          </label>
          <label>
            初始密码
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
            />
          </label>
          <button type="submit" className="primary" disabled={busy}>
            创建
          </button>
        </form>
      ) : null}
      <table>
        <thead>
          <tr>
            <th>姓名</th>
            <th>登录账号</th>
            <th>角色</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{item.display_name}</td>
              <td>{item.login_name ?? "—"}</td>
              <td>{ROLE_LABEL[item.role] ?? item.role}</td>
              <td>{item.status}</td>
              <td>
                {item.can_reset_password ? (
                  <button type="button" className="linkish" disabled={busy} onClick={() => void resetPassword(item)}>
                    重置密码
                  </button>
                ) : null}{" "}
                {item.can_reset_login ? (
                  <button type="button" className="linkish" disabled={busy} onClick={() => void resetLogin(item)}>
                    重置账号
                  </button>
                ) : null}{" "}
                {item.can_delete ? (
                  <button type="button" className="linkish" disabled={busy} onClick={() => void removeAccount(item)}>
                    删除
                  </button>
                ) : null}
                {!item.can_reset_password && !item.can_reset_login && !item.can_delete ? "—" : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function HotelSetup(props: { session: Session; onChanged: () => void }) {
  const [hotels, setHotels] = useState<Array<{ hotel_id: string; display_name: string; public_hotel_id: string | null }>>([]);
  const [publicId, setPublicId] = useState("");
  const [copied, setCopied] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [hotelTitle, setHotelTitle] = useState("");
  const [branchHotelName, setBranchHotelName] = useState("");
  const [managerName, setManagerName] = useState("");
  const [managerLogin, setManagerLogin] = useState("");
  const [managerPassword, setManagerPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    const profile = await api<{
      owner_display_name?: string;
      items: Array<{ hotel_id: string; display_name: string; public_hotel_id: string | null }>;
    }>("/v1/organization/hotel-profile", { token: props.session.accessToken });
    setHotels(profile.items);
    setOwnerName(profile.owner_display_name ?? "");
    const current = profile.items.find((item) => item.hotel_id === props.session.hotelId) ?? profile.items[0];
    if (current?.display_name) setHotelTitle(current.display_name);
    if (current?.public_hotel_id) setPublicId(current.public_hotel_id);
  }

  useEffect(() => {
    reload().catch((err: unknown) => setError(err instanceof Error ? err.message : "加载失败"));
    // Load owner hotel settings once per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.session.accessToken, props.session.hotelId]);

  async function saveHotelId(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const body: {
        hotel_id: string | null;
        display_name?: string;
        hotel_display_name?: string;
      } = { hotel_id: props.session.hotelId };
      if (ownerName.trim()) body.display_name = ownerName.trim();
      if (hotelTitle.trim()) body.hotel_display_name = hotelTitle.trim();
      await api<{ public_hotel_id: string | null; owner_display_name?: string; display_name?: string }>(
        "/v1/organization/hotel-profile",
        {
          method: "PUT",
          token: props.session.accessToken,
          body,
        },
      );
      setMessage("账号设置已保存");
      await reload();
      props.onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  }

  async function createManager(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (!branchHotelName.trim() || !managerName.trim() || !managerLogin.trim() || managerPassword.length < 6) {
      setError("请填写分店酒店名称、酒店经理姓名、登录账号，以及至少 6 位初始密码");
      return;
    }
    try {
      await api("/v1/organization/accounts", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          display_name: managerName.trim(),
          login_name: managerLogin.trim(),
          password: managerPassword,
          role: "branch_admin",
          hotel_id: props.session.hotelId,
          branch_display_name: branchHotelName.trim(),
        },
      });
      setBranchHotelName("");
      setManagerName("");
      setManagerLogin("");
      setManagerPassword("");
      setMessage("酒店经理账号已生成，并已建立其所代表的分店酒店");
      props.onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    }
  }

  const current = hotels.find((item) => item.hotel_id === props.session.hotelId) ?? hotels[0];

  return (
    <section className="panel">
      <h2>酒店账号设置</h2>
      <p className="muted">
        {current ? `${current.display_name}。` : ""}
        酒店 ID 由系统分配，生成后不能修改。酒店经理、服务员和 AI 账号登录时使用。
      </p>
      <form className="form-grid" onSubmit={(event) => void saveHotelId(event)}>
        <label>
          老板姓名
          <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
        </label>
        <label>
          酒店名称
          <input value={hotelTitle} onChange={(e) => setHotelTitle(e.target.value)} />
        </label>
        <div className="hotel-id-view">
          <span>酒店 ID</span>
          <strong className="hotel-id">{publicId ? publicId.toUpperCase() : "正在分配"}</strong>
          <span className="muted">酒店账号只能查看，不能修改。</span>
          {publicId ? (
            <button
              type="button"
              className="linkish"
              onClick={() => {
                const value = publicId.toUpperCase();
                const markCopied = () => setCopied(true);
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(value).then(markCopied).catch(() => {
                    const field = document.createElement("textarea");
                    field.value = value;
                    document.body.appendChild(field);
                    field.select();
                    document.execCommand("copy");
                    field.remove();
                    markCopied();
                  });
                  return;
                }
                markCopied();
              }}
            >
              {copied ? "已复制" : "复制酒店 ID"}
            </button>
          ) : null}
        </div>
        <button type="submit" className="primary">
          保存账号设置
        </button>
      </form>
      <form className="form-grid" onSubmit={(event) => void createManager(event)}>
        <p className="muted">酒店经理代表一间具体的分店酒店。生成经理账号时会同时建立该分店酒店。</p>
        <label>
          分店酒店名称
          <input value={branchHotelName} onChange={(e) => setBranchHotelName(e.target.value)} />
        </label>
        <label>
          酒店经理姓名
          <input value={managerName} onChange={(e) => setManagerName(e.target.value)} />
        </label>
        <label>
          登录账号
          <input value={managerLogin} onChange={(e) => setManagerLogin(e.target.value)} />
        </label>
        <label>
          初始密码
          <input type="password" value={managerPassword} onChange={(e) => setManagerPassword(e.target.value)} />
        </label>
        <button type="submit" className="primary">
          生成酒店经理账号
        </button>
      </form>
      {message ? <p>{message}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}

/** seed-tts-2.0 需用 uranus 系列音色；后续可按角色扩展更多选项 */
const AI_VOICE_SPEAKERS: Array<{ id: string; label: string }> = [
  { id: "zh_female_vv_uranus_bigtts", label: "Vivi 女声（默认）" },
  { id: "zh_female_gaolengyujie_uranus_bigtts", label: "高冷御姐" },
];

function BranchAccountCreate(props: {
  session: Session;
  onChanged: () => void;
  /** 老板在分店模式下也可建本店下级 */
  allowOwnerBranchCreate?: boolean;
  branchIdOverride?: string | null;
}) {
  const [role, setRole] = useState<"staff" | "front_desk" | "ai">("staff");
  const [aiKind, setAiKind] = useState<"room" | "front_desk" | "broadcast">("room");
  const [displayName, setDisplayName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [branches, setBranches] = useState<Array<{ branch_id: string; display_name: string }>>([]);
  const [branchId, setBranchId] = useState(
    props.branchIdOverride ?? props.session.branchId ?? "",
  );
  const [voiceSpeaker, setVoiceSpeaker] = useState(AI_VOICE_SPEAKERS[0]!.id);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isOwnerBranch =
    props.session.role === "hotel_owner" && Boolean(props.allowOwnerBranchCreate);
  const lockedBranchId = props.branchIdOverride?.trim() || "";
  const showBranchPicker = isOwnerBranch && !lockedBranchId;

  useEffect(() => {
    if (lockedBranchId) setBranchId(lockedBranchId);
  }, [lockedBranchId]);

  useEffect(() => {
    if (!showBranchPicker) return;
    void api<{ items: Array<{ id: string; display_name: string }> }>("/v1/organization/branches", {
      token: props.session.accessToken,
      query: { hotel_id: props.session.hotelId },
    })
      .then((data) => {
        const rows = (data.items ?? []).map((item) => ({
          branch_id: item.id,
          display_name: item.display_name,
        }));
        setBranches(rows);
        setBranchId((prev) => prev || rows[0]?.branch_id || "");
      })
      .catch(() => undefined);
  }, [showBranchPicker, props.session.accessToken, props.session.hotelId]);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const targetBranch = isOwnerBranch
      ? lockedBranchId || branchId
      : props.session.branchId;
    if (!targetBranch) {
      setError("请先选择分店");
      return;
    }
    try {
      await api("/v1/organization/accounts", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          display_name: displayName.trim(),
          login_name: loginName.trim(),
          password,
          role,
          hotel_id: props.session.hotelId,
          branch_id: targetBranch,
          ...(role === "ai"
            ? { voice_speaker: voiceSpeaker, ai_kind: aiKind }
            : {}),
        },
      });
      setDisplayName("");
      setLoginName("");
      setPassword("");
      setVoiceSpeaker(AI_VOICE_SPEAKERS[0]!.id);
      setAiKind("room");
      const label =
        role === "ai"
          ? aiKind === "front_desk"
            ? "前台 AI"
            : aiKind === "broadcast"
              ? "播报 AI"
              : "客房 AI"
          : role === "front_desk"
            ? "前台"
            : "服务员";
      setMessage(`${label}账号已生成`);
      props.onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <section className="panel">
      <h2>生成本店账号</h2>
      <p className="muted">
        {isOwnerBranch
          ? lockedBranchId
            ? "当前分店模式下可生成本店服务员、前台与三类 AI（客房 / 前台接待 / 播报）。"
            : "请先选择分店，再生成服务员、前台与三类 AI。"
          : "酒店经理在本店生成服务员、前台与 AI 账号。登录时需要填写酒店 ID。"}
      </p>
      <form className="form-grid" onSubmit={(event) => void createAccount(event)}>
        {showBranchPicker ? (
          <label>
            分店
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
              <option value="">请选择分店</option>
              {branches.map((branch) => (
                <option key={branch.branch_id} value={branch.branch_id}>
                  {branch.display_name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          账号类型
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as "staff" | "front_desk" | "ai")}
          >
            <option value="staff">服务员</option>
            <option value="front_desk">前台</option>
            <option value="ai">AI 账号</option>
          </select>
        </label>
        {role === "ai" ? (
          <label>
            AI 类型
            <select
              value={aiKind}
              onChange={(e) => setAiKind(e.target.value as "room" | "front_desk" | "broadcast")}
            >
              <option value="room">客房 AI（可建客房任务）</option>
              <option value="front_desk">前台 AI（接待介绍，不建客房任务）</option>
              <option value="broadcast">播报 AI（新任务语音提示两遍）</option>
            </select>
          </label>
        ) : null}
        <label>
          名称
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label>
          登录账号
          <input value={loginName} onChange={(e) => setLoginName(e.target.value)} />
        </label>
        <label>
          初始密码
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {role === "ai" ? (
          <label>
            对客音色
            <select value={voiceSpeaker} onChange={(e) => setVoiceSpeaker(e.target.value)}>
              {AI_VOICE_SPEAKERS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button type="submit" className="primary">
          生成账号
        </button>
      </form>
      {message ? <p>{message}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}

export function RoomsPage(props: { session: Session }) {
  const [devices, setDevices] = useState<Array<{ device_id: string; display_name?: string; online_status?: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        if (!props.session.hotelId) {
          setError("当前账号没有酒店范围，无法列出设备。");
          return;
        }
        const branches = await api<{ items: Array<{ id: string; display_name: string }> }>(
          "/v1/organization/branches",
          { token: props.session.accessToken, query: { hotel_id: props.session.hotelId } },
        );
        const target = props.session.branchId
          ? branches.items.filter((b) => b.id === props.session.branchId)
          : branches.items;
        const rows: Array<{ device_id: string; display_name?: string; online_status?: string }> = [];
        for (const branch of target) {
          const list = await api<Array<{ device_id: string; display_name?: string; online_status?: string }>>("/v1/devices", {
            token: props.session.accessToken,
            query: { hotel_id: props.session.hotelId, branch_id: branch.id },
          });
          rows.push(...list);
        }
        if (!cancelled) setDevices(rows);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "加载失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId]);

  return (
    <section className="panel">
      <h2>房间与设备</h2>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <ul className="list">
        {devices.map((device) => (
          <li key={device.device_id}>
            {device.display_name ?? device.device_id}
            {device.online_status ? ` · ${device.online_status}` : ""}
          </li>
        ))}
      </ul>
      {!loading && devices.length === 0 && !error ? <p className="muted">暂无设备记录。</p> : null}
    </section>
  );
}

export function FinancePage(props: { session: Session }) {
  const hotelId = props.session.hotelId;
  const { data, error, loading } = useLoad(
    () =>
      api<{ points_balance?: number; money_balance_cents?: string | number }>("/v1/hotel/finance/summary", {
        token: props.session.accessToken,
        query: { hotel_id: hotelId },
      }),
    [props.session.accessToken, hotelId],
  );
  return (
    <section className="panel">
      <h2>积分与余额</h2>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {data ? (
        <>
          <p>积分：{data.points_balance ?? "-"}</p>
          <p>余额（分）：{String(data.money_balance_cents ?? "-")}</p>
        </>
      ) : null}
    </section>
  );
}

type LlmProviderRow = {
  provider: string;
  display_name: string;
  base_url: string;
  model: string;
  endpoint_user?: string;
  endpoint_system_image?: string;
  endpoint_system_video?: string;
  api_key_configured: boolean;
  api_key_masked: string | null;
  speech_api_key_configured?: boolean;
  speech_api_key_masked?: string | null;
  billing_ak_configured?: boolean;
  billing_ak_masked?: string | null;
  enabled: boolean;
  is_default: boolean;
};

type LlmUsageRow = {
  provider: string;
  queryable: boolean;
  currency: string | null;
  remaining: string | null;
  spent: string | null;
  message: string;
};

type LlmDraft = {
  base_url: string;
  model: string;
  endpoint_user: string;
  endpoint_system_image: string;
  endpoint_system_video: string;
  api_key: string;
  speech_api_key: string;
  billing_access_key_id: string;
  billing_secret_access_key: string;
};

function emptyLlmDraft(): LlmDraft {
  return {
    base_url: "",
    model: "",
    endpoint_user: "",
    endpoint_system_image: "",
    endpoint_system_video: "",
    api_key: "",
    speech_api_key: "",
    billing_access_key_id: "",
    billing_secret_access_key: "",
  };
}

function llmDraftFromRow(row: LlmProviderRow): LlmDraft {
  return {
    base_url: row.base_url,
    model: row.model,
    endpoint_user: row.endpoint_user || row.model || "",
    endpoint_system_image: row.endpoint_system_image || "",
    endpoint_system_video: row.endpoint_system_video || "",
    api_key: "",
    speech_api_key: "",
    billing_access_key_id: "",
    billing_secret_access_key: "",
  };
}

function LlmPage(props: { session: Session }) {
  const [rows, setRows] = useState<LlmProviderRow[]>([]);
  const [usage, setUsage] = useState<Record<string, LlmUsageRow>>({});
  const [drafts, setDrafts] = useState<Record<string, LlmDraft>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function refreshUsage(providers: string[]) {
    const next: Record<string, LlmUsageRow> = {};
    await Promise.all(
      providers
        .filter((provider) => provider !== "mock")
        .map(async (provider) => {
          try {
            next[provider] = await api<LlmUsageRow>(`/v1/system/llm-providers/${provider}/usage`, {
              token: props.session.accessToken,
            });
          } catch (err) {
            next[provider] = {
              provider,
              queryable: false,
              currency: null,
              remaining: null,
              spent: null,
              message: err instanceof Error ? err.message : "费用查询失败",
            };
          }
        }),
    );
    setUsage(next);
  }

  async function reload() {
    setLoading(true);
    try {
      const list = await api<LlmProviderRow[]>("/v1/system/llm-providers", {
        token: props.session.accessToken,
      });
      setRows(list);
      const next: Record<string, LlmDraft> = {};
      for (const row of list) {
        next[row.provider] = llmDraftFromRow(row);
      }
      setDrafts(next);
      setError(null);
      void refreshUsage(list.map((row) => row.provider));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, [props.session.accessToken]);

  async function save(provider: string, makeDefault = false) {
    const draft = drafts[provider];
    if (!draft) return;
    setBusy(provider);
    setMessage(null);
    try {
      const body: Record<string, unknown> = {
        base_url: draft.base_url,
        enabled: true,
        make_default: makeDefault,
      };
      if (provider === "volcano") {
        body.endpoint_user = draft.endpoint_user.trim();
        body.endpoint_system_image = draft.endpoint_system_image.trim();
        body.endpoint_system_video = draft.endpoint_system_video.trim();
        body.model = draft.endpoint_user.trim();
        if (draft.billing_access_key_id.trim()) {
          body.billing_access_key_id = draft.billing_access_key_id.trim();
        }
        if (draft.billing_secret_access_key.trim()) {
          body.billing_secret_access_key = draft.billing_secret_access_key.trim();
        }
        if (draft.speech_api_key.trim()) body.speech_api_key = draft.speech_api_key.trim();
      } else {
        body.model = draft.model;
      }
      if (draft.api_key.trim()) body.api_key = draft.api_key.trim();
      await api(`/v1/system/llm-providers/${provider}`, {
        method: "PUT",
        token: props.session.accessToken,
        body,
      });
      setMessage(makeDefault ? `${provider} 已设为默认并启用` : `${provider} 已保存`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(null);
    }
  }

  async function test(provider: string) {
    setBusy(provider);
    setMessage(null);
    try {
      const res = await api<{ ok: boolean; error?: string; sample_intent?: string }>(
        `/v1/system/llm-providers/${provider}/test`,
        { method: "POST", token: props.session.accessToken },
      );
      if (!res.ok) setError(res.error ?? "探测失败");
      else {
        setError(null);
        setMessage(`探测成功：intent=${res.sample_intent ?? "ok"}`);
      }
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "探测失败");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel">
      <h2>大模型配置</h2>
      <p className="muted">
        系统管理员和运营管理员可在这里配置火山方舟（豆包）和 DeepSeek。火山方舟请按用途填写不同接入点 ID（ep-xxxxxxxx）：用户端只用于对话，系统端用于经理建造 AI 账号时的形象/素材生产。DeepSeek 可查剩余余额；火山余额需另配费用中心 AK/SK。
      </p>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}
      <div className="form-grid">
        {rows.map((row) => {
          const draft = drafts[row.provider] ?? emptyLlmDraft();
          const bill = usage[row.provider];
          return (
            <div key={row.provider} className="panel" style={{ boxShadow: "none", border: "1px solid #e4e9f0" }}>
              <h3>
                {row.display_name}
                {row.is_default ? " · 当前默认" : ""}
                {row.enabled ? " · 已启用" : " · 未启用"}
              </h3>
              <p className="muted">
                {row.api_key_configured ? `推理密钥已配置：${row.api_key_masked}` : "尚未配置推理密钥"}
              </p>
              {row.provider !== "mock" ? (
                <p className="muted">
                  {bill
                    ? bill.queryable
                      ? `剩余：${bill.remaining ?? "—"} ${bill.currency ?? ""}；花费：${bill.spent ?? "接口未提供"}`
                      : bill.message
                    : "费用信息加载中…"}
                </p>
              ) : null}
              <label>
                Base URL
                <input
                  value={draft.base_url}
                  onChange={(event) =>
                    setDrafts({ ...drafts, [row.provider]: { ...draft, base_url: event.target.value } })
                  }
                />
              </label>
              {row.provider === "volcano" ? (
                <>
                  <p className="muted" style={{ marginBottom: 0 }}>
                    Model / Endpoint 分类
                  </p>
                  <label>
                    用户端 · 对话（AI 账户 ↔ 客人）
                    <input
                      value={draft.endpoint_user}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.provider]: { ...draft, endpoint_user: event.target.value },
                        })
                      }
                      placeholder="ep-xxxxxxxx（文本对话接入点，无需图/视频模型）"
                    />
                  </label>
                  <label>
                    系统端 · 图片/数字人形象
                    <input
                      value={draft.endpoint_system_image}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.provider]: { ...draft, endpoint_system_image: event.target.value },
                        })
                      }
                      placeholder="ep-xxxxxxxx（经理建 AI 账号时生成形象）"
                    />
                  </label>
                  <label>
                    系统端 · 视频素材
                    <input
                      value={draft.endpoint_system_video}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.provider]: { ...draft, endpoint_system_video: event.target.value },
                        })
                      }
                      placeholder="ep-xxxxxxxx（可选，相关视频素材）"
                    />
                  </label>
                  <p className="muted" style={{ marginBottom: 0 }}>
                    对客语音鉴权（openspeech /plan，不是 ep 接入点）
                    {row.speech_api_key_configured
                      ? ` · 已配置：${row.speech_api_key_masked}`
                      : " · 未单独配置时回落对话 Key（需已开通 Agent Plan 语音）"}
                  </p>
                  <label>
                    语音 API Key（留空不改；音色在生成 AI 账号时选择）
                    <input
                      type="password"
                      value={draft.speech_api_key}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.provider]: { ...draft, speech_api_key: event.target.value },
                        })
                      }
                      autoComplete="off"
                      placeholder="Agent Plan 语音可用的 Key"
                    />
                  </label>
                </>
              ) : (
                <label>
                  Model / Endpoint
                  <input
                    value={draft.model}
                    onChange={(event) =>
                      setDrafts({ ...drafts, [row.provider]: { ...draft, model: event.target.value } })
                    }
                    placeholder="deepseek-chat"
                  />
                </label>
              )}
              {row.provider !== "mock" ? (
                <label>
                  API Key（留空表示不改）
                  <input
                    type="password"
                    value={draft.api_key}
                    onChange={(event) =>
                      setDrafts({ ...drafts, [row.provider]: { ...draft, api_key: event.target.value } })
                    }
                    autoComplete="off"
                  />
                </label>
              ) : null}
              {row.provider === "volcano" ? (
                <>
                  <p className="muted">
                    费用查询 IAM AK
                    {row.billing_ak_configured
                      ? `（已配置：${row.billing_ak_masked ?? "****"}）`
                      : "（可选）"}
                  </p>
                  <label>
                    Billing Access Key ID（留空不改）
                    <input
                      value={draft.billing_access_key_id}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.provider]: { ...draft, billing_access_key_id: event.target.value },
                        })
                      }
                      autoComplete="off"
                    />
                  </label>
                  <label>
                    Billing Secret Access Key（留空不改）
                    <input
                      type="password"
                      value={draft.billing_secret_access_key}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.provider]: { ...draft, billing_secret_access_key: event.target.value },
                        })
                      }
                      autoComplete="off"
                    />
                  </label>
                </>
              ) : null}
              <div className="row">
                <button type="button" className="primary" disabled={busy === row.provider} onClick={() => void save(row.provider)}>
                  保存
                </button>
                <button type="button" disabled={busy === row.provider} onClick={() => void save(row.provider, true)}>
                  设为默认并启用
                </button>
                {row.provider !== "mock" ? (
                  <>
                    <button type="button" disabled={busy === row.provider} onClick={() => void test(row.provider)}>
                      探测调用
                    </button>
                    <button
                      type="button"
                      disabled={busy === row.provider}
                      onClick={() => void refreshUsage([row.provider])}
                    >
                      刷新费用
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function AuditPage(props: { session: Session }) {
  const { data, error, loading } = useLoad(
    () =>
      api<{ items?: Array<{ id: string; action: string; created_at?: string }> } | Array<{ id: string; action: string }>>(
        "/v1/audit-logs",
        { token: props.session.accessToken, query: { hotel_id: props.session.hotelId } },
      ),
    [props.session.accessToken, props.session.hotelId],
  );
  const items = Array.isArray(data) ? data : (data?.items ?? []);
  return (
    <section className="panel">
      <h2>审计</h2>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <ul className="list">
        {items.map((item) => (
          <li key={item.id}>{item.action}</li>
        ))}
      </ul>
    </section>
  );
}

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  version: number;
  room_id: string | null;
};

function TasksPage(props: { session: Session }) {
  const [tick, setTick] = useState(0);
  const { data, error, loading } = useLoad(
    () =>
      api<{ items: TaskItem[] }>("/v1/tasks", {
        token: props.session.accessToken,
        query: { hotel_id: props.session.hotelId, branch_id: props.session.branchId },
      }),
    [props.session.accessToken, props.session.hotelId, props.session.branchId, tick],
  );
  const items = data?.items ?? [];

  async function act(task: TaskItem, action: string) {
    await api(`/v1/tasks/${task.id}/actions`, {
      method: "POST",
      token: props.session.accessToken,
      body: { action, expected_version: task.version },
    });
    setTick((n) => n + 1);
  }

  return (
    <section className="panel">
      <h2>任务</h2>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <ul className="list">
        {items.map((task) => (
          <li key={task.id}>
            <strong>{task.service_code}</strong> · {task.status} · {task.priority}
            {props.session.role === "staff" || props.session.role === "branch_admin" || props.session.role === "hotel_owner" ? (
              <div className="row">
                <button type="button" onClick={() => void act(task, "accept")}>
                  接单
                </button>
                <button type="button" onClick={() => void act(task, "complete")}>
                  完成
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {items.length === 0 && !loading && !error ? <p className="muted">当前没有可见任务。</p> : null}
    </section>
  );
}

function ChatPage(props: { session: Session }) {
  const contacts = useLoad(
    () =>
      api<Array<{ contact_id: string; display_name: string; role: string }> | { items: Array<{ contact_id: string; display_name: string; role: string }> }>(
        "/v1/chat/contacts",
        {
          token: props.session.accessToken,
          query: { hotel_id: props.session.hotelId, branch_id: props.session.branchId },
        },
      ),
    [props.session.accessToken, props.session.hotelId, props.session.branchId],
  );
  const conversations = useLoad(
    () =>
      api<Array<{ conversation_id: string; type: string; last_message: { body: string } | null; can_send: boolean }>>(
        "/v1/chat/conversations",
        {
          token: props.session.accessToken,
          query: { hotel_id: props.session.hotelId, branch_id: props.session.branchId },
        },
      ),
    [props.session.accessToken],
  );
  const contactItems = useMemo(() => {
    const raw = contacts.data;
    if (!raw) return [];
    return Array.isArray(raw) ? raw : raw.items;
  }, [contacts.data]);

  return (
    <section className="panel">
      <h2>聊天</h2>
      {props.session.role === "staff" ? <p className="muted">服务员可以查看 AI 消息，但不能向 AI 发送消息。</p> : null}
      {contacts.error ? <p className="error">{contacts.error}</p> : null}
      {conversations.error ? <p className="error">{conversations.error}</p> : null}
      <h3>联系人</h3>
      <ul className="list">
        {contactItems.map((c) => (
          <li key={c.contact_id}>
            {c.display_name} · {ROLE_LABEL[c.role] ?? c.role}
          </li>
        ))}
      </ul>
      <h3>会话</h3>
      <ul className="list">
        {(conversations.data ?? []).map((c) => (
          <li key={c.conversation_id}>
            {c.type} · {c.last_message?.body ?? "暂无消息"}
            {c.can_send ? "" : " · 只读"}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PadPage(props: { session: Session }) {
  return <GuestAiSurface session={props.session} onLogout={() => undefined} />;
}

function GuestPage(props: { session: Session }) {
  return <GuestAiSurface session={props.session} onLogout={() => undefined} />;
}
