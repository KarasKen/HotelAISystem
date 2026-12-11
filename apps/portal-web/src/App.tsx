import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "./api";
import { defaultPage, navForRole, ROLE_LABEL } from "./roles";
import { loadSession, saveSession, type Session } from "./session";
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

export function App() {
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [page, setPage] = useState(() => defaultPage(loadSession()?.role ?? "guest"));

  function enter(next: Session) {
    saveSession(next);
    setSession(next);
    setPage(defaultPage(next.role));
  }

  function logout() {
    saveSession(null);
    setSession(null);
  }

  useEffect(() => {
    function onRefresh(event: Event) {
      const next = (event as CustomEvent<Session>).detail;
      if (next) setSession(next);
    }
    function onCleared() {
      setSession(null);
    }
    window.addEventListener("hotel-session-refreshed", onRefresh);
    window.addEventListener("hotel-session-cleared", onCleared);
    return () => {
      window.removeEventListener("hotel-session-refreshed", onRefresh);
      window.removeEventListener("hotel-session-cleared", onCleared);
    };
  }, []);

  if (!session) return <LoginScreen onEnter={enter} />;

  if (usesWeChatShell(session.role)) {
    return <WeChatWorkspace session={session} onLogout={logout} />;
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

export function OrgPage(props: { session: Session }) {
  const [tick, setTick] = useState(0);
  const { data, error, loading } = useLoad(
    () =>
      api<{ items: Array<{ id: string; display_name: string; role: string; status: string; branch_id: string | null; branch_display_name?: string | null; login_name?: string | null }> }>(
        "/v1/organization/accounts",
        {
          token: props.session.accessToken,
          query: { hotel_id: props.session.hotelId },
        },
      ),
    [props.session.accessToken, props.session.hotelId, tick],
  );

  return (
    <>
      {props.session.role === "hotel_owner" ? (
        <HotelSetup session={props.session} onChanged={() => setTick((n) => n + 1)} />
      ) : null}
      {props.session.role === "branch_admin" ? (
        <BranchAccountCreate session={props.session} onChanged={() => setTick((n) => n + 1)} />
      ) : null}
      <section className="panel">
        <h2>组织与账号</h2>
        {props.session.role === "branch_admin" ? (
          <p className="muted">仅显示本分店且由当前管理员创建的账号。</p>
        ) : null}
        {props.session.role === "sub_ops_admin" ? <p className="muted">子运营不能新增子运营，也不能修改上级账号。</p> : null}
        {loading ? <p>加载中…</p> : null}
        {error ? <p className="error">{error}</p> : null}
        {data ? (
          <table>
            <thead>
              <tr>
                <th>名称</th>
                <th>角色</th>
                <th>分店酒店</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.display_name}</td>
                  <td>{ROLE_LABEL[item.role] ?? item.role}</td>
                  <td>{item.branch_display_name ?? "—"}</td>
                  <td>{item.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </>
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

function BranchAccountCreate(props: { session: Session; onChanged: () => void }) {
  const [role, setRole] = useState<"staff" | "ai">("staff");
  const [displayName, setDisplayName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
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
          branch_id: props.session.branchId,
        },
      });
      setDisplayName("");
      setLoginName("");
      setPassword("");
      setMessage(role === "ai" ? "AI 账号已生成" : "服务员账号已生成");
      props.onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <section className="panel">
      <h2>生成本店账号</h2>
      <p className="muted">酒店经理在本店生成 AI 账号和服务员账号。这些账号登录时需要填写酒店 ID。</p>
      <form className="form-grid" onSubmit={(event) => void createAccount(event)}>
        <label>
          账号类型
          <select value={role} onChange={(e) => setRole(e.target.value as "staff" | "ai")}>
            <option value="staff">服务员</option>
            <option value="ai">AI 账号</option>
          </select>
        </label>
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

function LlmPage(props: { session: Session }) {
  const { data, error, loading } = useLoad(
    () =>
      api<Array<{ provider: string; display_name: string; model: string; enabled: boolean; is_default: boolean }>>(
        "/v1/system/llm-providers",
        { token: props.session.accessToken },
      ),
    [props.session.accessToken],
  );
  return (
    <section className="panel">
      <h2>大模型</h2>
      {loading ? <p>加载中…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <ul className="list">
        {(data ?? []).map((row) => (
          <li key={row.provider}>
            {row.display_name} · {row.model || "未设置模型"} · {row.enabled ? "启用" : "停用"}
            {row.is_default ? " · 默认" : ""}
          </li>
        ))}
      </ul>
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
  const [text, setText] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setError(null);
    try {
      const res = await api<{
        intent?: { reply_text?: string };
        reply_text?: string;
        stage?: string;
      }>("/v1/ai/turns", {
        method: "POST",
        token: props.session.accessToken,
        body: {
          hotel_id: props.session.hotelId,
          branch_id: props.session.branchId,
          text,
        },
      });
      setResult(res.intent?.reply_text ?? res.reply_text ?? "已收到需求。");
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    }
  }

  return (
    <section className="panel">
      <h2>客房服务</h2>
      <p className="muted">房间 AI 登录后，在此接收旅客的文字需求。</p>
      <div className="row">
        {["客房送物", "客房清洁", "维修报修", "咨询问答"].map((item) => (
          <button key={item} type="button" onClick={() => setText(item)}>
            {item}
          </button>
        ))}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} style={{ width: "100%" }} />
      <div className="row">
        <button type="button" className="primary" onClick={() => void send()}>
          发送
        </button>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {result ? <p>{result}</p> : null}
    </section>
  );
}

function GuestPage(props: { session: Session }) {
  return (
    <section className="panel">
      <h2>远程服务</h2>
      <p>已绑定当前住次。退房或解绑后，远程服务会停止。</p>
      <p className="muted">住次：{props.session.stayId ?? "-"}</p>
      <p className="muted">房间：{props.session.roomId ?? "-"}</p>
    </section>
  );
}
