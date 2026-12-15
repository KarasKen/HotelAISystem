import { useEffect, useMemo, useState } from "react";
import {
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { api, rememberMobileAuth, subscribeMobileAuth } from "./src/api";
import { defaultPage, navForRole, ROLE_LABEL } from "./src/roles";
import { BroadcastAiSurface } from "./src/BroadcastAiSurface";
import { GuestAiSurface } from "./src/GuestAiSurface";
import { MobileWeChat, usesWeChatShell } from "./src/WeChatWorkspace";

type Session = {
  accessToken: string;
  refreshToken?: string;
  role: string;
  displayName: string;
  accountId?: string;
  hotelId: string | null;
  branchId: string | null;
  stayId?: string;
  roomId?: string;
};

type LoginResponse = {
  tokens: { access_token: string; refresh_token: string };
  principal: { hotel_id: string | null; branch_id: string | null };
  account: { id?: string; display_name: string; role: string };
};

type GuestBindResponse = {
  access_token: string;
  refresh_token: string;
  hotel_id: string;
  branch_id: string;
  stay_id: string;
  room_id: string;
};

const MOBILE_SESSION_KEY = "hotel_mobile_session";

function readQuickParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

function sessionStore(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    if (readQuickParam("quick_account") || window.self !== window.top) {
      return typeof sessionStorage === "undefined" ? null : sessionStorage;
    }
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function loadMobileSession(): Session | null {
  try {
    const store = sessionStore();
    if (!store) return null;
    const raw = store.getItem(MOBILE_SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function saveMobileSession(session: Session | null) {
  try {
    const store = sessionStore();
    if (!store) return;
    if (!session) store.removeItem(MOBILE_SESSION_KEY);
    else store.setItem(MOBILE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Session still works for this window when storage is unavailable.
  }
}

function rememberSession(next: Session | null) {
  if (!next) {
    rememberMobileAuth(null);
    saveMobileSession(null);
    return;
  }
  rememberMobileAuth(
    next.refreshToken
      ? { accessToken: next.accessToken, refreshToken: next.refreshToken }
      : { accessToken: next.accessToken },
  );
  saveMobileSession(next);
}

export default function App() {
  const quickAccount = readQuickParam("quick_account");
  const openSettings = readQuickParam("quick_view") === "settings";
  const [session, setSession] = useState<Session | null>(() => {
    if (quickAccount) return null;
    const saved = loadMobileSession();
    if (saved) rememberSession(saved);
    return saved;
  });
  const [page, setPage] = useState("home");
  const [quickError, setQuickError] = useState<string | null>(null);

  function enter(next: Session) {
    rememberSession(next);
    setSession(next);
    setPage(defaultPage(next.role));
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
        enter({
          accessToken: res.tokens.access_token,
          refreshToken: res.tokens.refresh_token,
          role: res.account.role,
          displayName: res.account.display_name,
          hotelId: res.principal.hotel_id,
          ...(res.account.id ? { accountId: res.account.id } : {}),
          branchId: res.principal.branch_id,
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setQuickError(err instanceof Error ? err.message : "快速登录失败");
      });
    return () => {
      cancelled = true;
    };
  }, [quickAccount]);

  useEffect(() => {
    return subscribeMobileAuth((next) => {
      if (!next) {
        setSession(null);
        return;
      }
      setSession((prev) => {
        if (!prev) return prev;
        const updated = { ...prev, accessToken: next.accessToken };
        if (next.refreshToken) updated.refreshToken = next.refreshToken;
        saveMobileSession(updated);
        return updated;
      });
    });
  }, []);

  if (!session) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        {quickAccount && !quickError ? (
          <View style={styles.body}>
            <Text style={styles.hero}>正在登录…</Text>
          </View>
        ) : (
          <LoginScreen onEnter={enter} initialError={quickError} />
        )}
      </SafeAreaView>
    );
  }

  if (usesWeChatShell(session.role)) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <MobileWeChat
          session={session}
          initialTab={openSettings ? "settings" : "messages"}
          onLogout={() => {
            rememberSession(null);
            setSession(null);
          }}
          settings={({ region }) => <MobileSettingsMenu session={session} activeRegion={region} />}
        />
      </SafeAreaView>
    );
  }

  if (session.role === "ai") {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <AiSurfaceRouter
          session={session}
          onLogout={() => {
            rememberSession(null);
            setSession(null);
          }}
        />
      </SafeAreaView>
    );
  }

  if (session.role === "guest") {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <GuestAiSurface
          session={session}
          onLogout={() => {
            rememberSession(null);
            setSession(null);
          }}
        />
      </SafeAreaView>
    );
  }

  const items = navForRole(session.role);
  const current = items.some((item) => item.id === page) ? page : defaultPage(session.role);

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar />
      <View style={styles.appHeader}>
        <Text style={styles.channelOnDark}>App</Text>
        <Text style={styles.title}>{session.displayName}</Text>
        <Text style={styles.muted}>{ROLE_LABEL[session.role] ?? session.role}</Text>
      </View>
      <ScrollView contentContainerStyle={styles.body}>
        <PageBody page={current} session={session} />
        <Pressable
          onPress={() => {
            rememberSession(null);
            setSession(null);
          }}
        >
          <Text style={styles.link}>退出登录</Text>
        </Pressable>
      </ScrollView>
      <View style={styles.tabs}>
        {items.map((item) => (
          <Pressable key={item.id} style={styles.tab} onPress={() => setPage(item.id)}>
            <Text style={[styles.tabText, item.id === current ? styles.tabActive : null]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

function AiSurfaceRouter(props: { session: Session; onLogout: () => void }) {
  const [kind, setKind] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string | undefined>(undefined);
  const [stayOpen, setStayOpen] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      try {
        const profile = await api<{
          kind?: string;
          room_id?: string | null;
          stay_open?: boolean;
        } | null>("/v1/ai/me", {
          token: props.session.accessToken,
        });
        if (cancelled) return;
        setKind(profile?.kind ?? "room");
        if (profile?.room_id) setRoomId(profile.room_id);
        setStayOpen(
          profile?.kind && profile.kind !== "room" ? true : Boolean(profile?.stay_open),
        );
      } catch {
        if (!cancelled) {
          setKind("room");
          setStayOpen(false);
        }
      }
    }
    void loadProfile();
    // 开房/退房后尽快同步 stay_open，以便对客页复位语音输入
    const timer = setInterval(() => {
      void loadProfile();
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [props.session.accessToken]);

  if (!kind) {
    return (
      <View style={styles.body}>
        <Text style={styles.muted}>正在识别 AI 类型…</Text>
      </View>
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

function LoginScreen(props: { onEnter: (session: Session) => void; initialError?: string | null }) {
  const [mode, setMode] = useState<"account" | "register" | "guest">("account");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [hotelPublicId, setHotelPublicId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [hotelName, setHotelName] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(props.initialError ?? null);
  const [busy, setBusy] = useState(false);

  function enterAccount(res: LoginResponse) {
    props.onEnter({
      accessToken: res.tokens.access_token,
      refreshToken: res.tokens.refresh_token,
      role: res.account.role,
      displayName: res.account.display_name,
      hotelId: res.principal.hotel_id,
      ...(res.account.id ? { accountId: res.account.id } : {}),
      branchId: res.principal.branch_id,
    });
  }

  async function submitAccount() {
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
      enterAccount(res);
    } catch (err) {
      const message = err instanceof Error ? err.message : "登录失败";
      setError(message === "Invalid credentials" ? "账号或密码不正确" : message);
    } finally {
      setBusy(false);
    }
  }

  async function submitRegister() {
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
      enterAccount(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败");
    } finally {
      setBusy(false);
    }
  }

  async function submitGuest() {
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
        hotelId: res.hotel_id,
        branchId: res.branch_id,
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
    <ScrollView contentContainerStyle={styles.login}>
      <Text style={styles.channel}>App</Text>
      <Text style={styles.hero}>酒店服务</Text>
      <Text style={styles.muted}>同一个 App 登录，按身份显示对应功能。</Text>
      <View style={styles.modeRow}>
        <Pressable onPress={() => setMode("account")}>
          <Text style={mode === "account" ? styles.tabActive : styles.muted}>账号登录</Text>
        </Pressable>
        <Pressable onPress={() => setMode("register")}>
          <Text style={mode === "register" ? styles.tabActive : styles.muted}>注册酒店账号</Text>
        </Pressable>
        <Pressable onPress={() => setMode("guest")}>
          <Text style={mode === "guest" ? styles.tabActive : styles.muted}>旅客入住码</Text>
        </Pressable>
      </View>
      {mode === "account" ? (
        <>
          <Text style={styles.muted}>账号（必填）</Text>
          <TextInput style={styles.input} placeholder="账号" value={loginName} onChangeText={setLoginName} autoCapitalize="none" />
          <Text style={styles.muted}>密码（必填）</Text>
          <TextInput style={styles.input} placeholder="密码" value={password} onChangeText={setPassword} secureTextEntry />
          <Text style={styles.muted}>酒店 ID（经理、服务员、AI 必填）</Text>
          <TextInput
            style={styles.input}
            placeholder="酒店 ID（经理、服务员、AI 填写）"
            value={hotelPublicId}
            onChangeText={setHotelPublicId}
            autoCapitalize="none"
          />
          <Text style={styles.muted}>酒店老板不用填写酒店 ID。酒店 ID 由系统分配，酒店账号可在组织页查看。</Text>
          <Pressable style={styles.button} onPress={() => void submitAccount()} disabled={busy}>
            <Text style={styles.buttonText}>{busy ? "登录中…" : "登录"}</Text>
          </Pressable>
        </>
      ) : mode === "register" ? (
        <>
          <Text style={styles.muted}>注册只创建酒店老板账号。酒店经理、服务员和 AI 账号由酒店内部生成。注册成功后，系统会分配酒店 ID，生成后不能修改。</Text>
          <Text style={styles.muted}>登录账号（必填）</Text>
          <TextInput style={styles.input} placeholder="登录账号" value={loginName} onChangeText={setLoginName} autoCapitalize="none" />
          <Text style={styles.muted}>密码（必填）</Text>
          <TextInput style={styles.input} placeholder="密码" value={password} onChangeText={setPassword} secureTextEntry />
          <Text style={styles.muted}>确认密码（必填）</Text>
          <TextInput style={styles.input} placeholder="确认密码" value={confirm} onChangeText={setConfirm} secureTextEntry />
          <Text style={styles.muted}>老板姓名（可选，可稍后在账号设置里填写）</Text>
          <TextInput style={styles.input} placeholder="老板姓名" value={displayName} onChangeText={setDisplayName} />
          <Text style={styles.muted}>酒店名称（可选，可稍后在账号设置里填写）</Text>
          <TextInput style={styles.input} placeholder="酒店名称" value={hotelName} onChangeText={setHotelName} />
          <Pressable style={styles.button} onPress={() => void submitRegister()} disabled={busy}>
            <Text style={styles.buttonText}>{busy ? "注册中…" : "注册并进入"}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Text style={styles.muted}>一次性入住码（必填）</Text>
          <TextInput style={styles.input} placeholder="一次性入住码" value={code} onChangeText={setCode} autoCapitalize="none" />
          <Text style={styles.muted}>称呼（可选）</Text>
          <TextInput style={styles.input} placeholder="称呼（可选）" value={label} onChangeText={setLabel} />
          <Pressable style={styles.button} onPress={() => void submitGuest()} disabled={busy}>
            <Text style={styles.buttonText}>{busy ? "绑定中…" : "进入客房服务"}</Text>
          </Pressable>
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

function PageBody(props: { page: string; session: Session }) {
  if (props.page === "org") return <OrgPage session={props.session} />;
  if (props.page === "finance") return <FinancePage session={props.session} />;
  if (props.page === "llm") return <LlmPage session={props.session} />;
  if (props.page === "profile" || props.page === "security") {
    return <PersonalSettingsPage session={props.session} />;
  }
  if (props.page === "audit") return <AuditPage session={props.session} />;
  if (props.page === "chat") return <ChatPage session={props.session} />;
  if (props.page === "pad") return <PadPage session={props.session} />;
  if (props.page === "guest") return <GuestPage session={props.session} />;
  if (props.page === "tasks" || props.page === "workbench" || props.page === "home") {
    return (
      <View>
        {props.page !== "tasks" ? <OwnerHome session={props.session} /> : null}
        <TasksPage session={props.session} />
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <Text>当前身份没有这个页面。</Text>
    </View>
  );
}

function MobileSettingsMenu(props: { session: Session; activeRegion?: string }) {
  const [view, setView] = useState<"menu" | "personal" | "home" | "org" | "recycle" | "completed">("menu");
  const [recycleTasks, setRecycleTasks] = useState<
    Array<{ id: string; service_code: string; status: string; summary?: string | null }>
  >([]);
  const [recycleChats, setRecycleChats] = useState<Array<{ id: string; preview: Array<{ body: string }> }>>([]);
  const [completedTasks, setCompletedTasks] = useState<
    Array<{ id: string; service_code: string; status: string; summary?: string | null; room_number?: string | null }>
  >([]);
  const [canPurge, setCanPurge] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  async function loadRecycle() {
    const data = await api<{
      conversations: Array<{ id: string; preview: Array<{ body: string }> }>;
      tasks: Array<{ id: string; service_code: string; status: string; summary?: string | null }>;
    }>("/v1/archive/recycle-bin", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: props.session.branchId,
      },
    });
    setRecycleChats(data.conversations ?? []);
    setRecycleTasks(data.tasks ?? []);
  }

  async function loadCompleted() {
    const data = await api<{
      items: Array<{
        id: string;
        service_code: string;
        status: string;
        summary?: string | null;
        room_number?: string | null;
      }>;
      can_purge?: boolean;
    }>("/v1/archive/completed", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: props.session.branchId,
      },
    });
    setCompletedTasks(data.items ?? []);
    setCanPurge(Boolean(data.can_purge));
  }

  if (view === "personal") {
    return (
      <View>
        <View style={styles.card}>
          <Pressable onPress={() => setView("menu")}>
            <Text style={styles.link}>← 返回设置</Text>
          </Pressable>
          <Text style={styles.cardTitle}>个人设置</Text>
          <Text style={styles.muted}>
            {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
          </Text>
        </View>
        <ChangePasswordPage session={props.session} embedded />
      </View>
    );
  }
  if (view === "home") {
    return (
      <View>
        <Pressable onPress={() => setView("menu")}>
          <Text style={styles.link}>← 返回设置</Text>
        </Pressable>
        <OwnerHome session={props.session} />
      </View>
    );
  }
  if (view === "org") {
    return (
      <View>
        <Pressable onPress={() => setView("menu")}>
          <Text style={styles.link}>← 返回设置</Text>
        </Pressable>
        <OrgPage session={props.session} activeRegion={props.activeRegion} />
      </View>
    );
  }
  if (view === "recycle") {
    return (
      <View style={styles.card}>
        <Pressable onPress={() => setView("menu")}>
          <Text style={styles.link}>← 返回设置</Text>
        </Pressable>
        <Text style={styles.cardTitle}>回收站</Text>
        <Text style={styles.muted}>退房归档只读；满一个月自动清除。</Text>
        {recycleChats.length === 0 && recycleTasks.length === 0 ? (
          <Text style={styles.muted}>回收站为空。</Text>
        ) : null}
        {recycleChats.map((chat) => (
          <View key={chat.id} style={styles.settingsItem}>
            <Text style={styles.settingsItemTitle}>回收聊天</Text>
            <Text style={styles.muted}>{chat.preview.map((p) => p.body).join(" / ") || "（无预览）"}</Text>
          </View>
        ))}
        {recycleTasks.map((task) => (
          <View key={task.id} style={styles.settingsItem}>
            <Text style={styles.settingsItemTitle}>{task.service_code}</Text>
            <Text style={styles.muted}>{task.status}{task.summary ? ` · ${task.summary}` : ""}</Text>
          </View>
        ))}
      </View>
    );
  }
  if (view === "completed") {
    return (
      <View style={styles.card}>
        <Pressable onPress={() => setView("menu")}>
          <Text style={styles.link}>← 返回设置</Text>
        </Pressable>
        <Text style={styles.cardTitle}>已完成内容库</Text>
        <Text style={styles.muted}>
          {props.session.role === "staff"
            ? "本分店近一个月。"
            : props.session.role === "branch_admin"
              ? "本分店全部。"
              : "全店；老板可清除。"}
        </Text>
        {canPurge ? (
          <Pressable
            style={styles.settingsItem}
            onPress={() => {
              void (async () => {
                setArchiveError(null);
                try {
                  await api("/v1/archive/completed", {
                    method: "DELETE",
                    token: props.session.accessToken,
                    body: {
                      hotel_id: props.session.hotelId,
                      branch_id: props.session.branchId,
                    },
                  });
                  await loadCompleted();
                } catch (err) {
                  setArchiveError(err instanceof Error ? err.message : "清除失败");
                }
              })();
            }}
          >
            <Text style={styles.settingsItemTitle}>清除已完成库</Text>
          </Pressable>
        ) : null}
        {archiveError ? <Text style={styles.muted}>{archiveError}</Text> : null}
        {completedTasks.length === 0 ? <Text style={styles.muted}>暂无已完成记录。</Text> : null}
        {completedTasks.map((task) => (
          <View key={task.id} style={styles.settingsItem}>
            <Text style={styles.settingsItemTitle}>
              {task.service_code}
              {task.room_number ? ` · 房 ${task.room_number}` : ""}
            </Text>
            <Text style={styles.muted}>{task.status}{task.summary ? ` · ${task.summary}` : ""}</Text>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>设置</Text>
      <Text style={styles.muted}>
        {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
      </Text>
      <Pressable style={styles.settingsItem} onPress={() => setView("personal")}>
        <View>
          <Text style={styles.settingsItemTitle}>个人设置</Text>
          <Text style={styles.muted}>修改自己的登录密码</Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
      <Pressable style={styles.settingsItem} onPress={() => setView("home")}>
        <Text style={styles.settingsItemTitle}>工作台概览</Text>
        <Text style={styles.muted}>›</Text>
      </Pressable>
      {props.session.role === "hotel_owner" || props.session.role === "branch_admin" ? (
        <Pressable style={styles.settingsItem} onPress={() => setView("org")}>
          <View>
            <Text style={styles.settingsItemTitle}>组织与账号</Text>
            <Text style={styles.muted}>生成下级 · 账号列表</Text>
          </View>
          <Text style={styles.muted}>›</Text>
        </Pressable>
      ) : null}
      <Pressable
        style={styles.settingsItem}
        onPress={() => {
          setView("recycle");
          void loadRecycle().catch((err: unknown) =>
            setArchiveError(err instanceof Error ? err.message : "加载失败"),
          );
        }}
      >
        <View>
          <Text style={styles.settingsItemTitle}>回收站</Text>
          <Text style={styles.muted}>退房归档 · 只读 · 满月清除</Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
      <Pressable
        style={styles.settingsItem}
        onPress={() => {
          setView("completed");
          void loadCompleted().catch((err: unknown) =>
            setArchiveError(err instanceof Error ? err.message : "加载失败"),
          );
        }}
      >
        <View>
          <Text style={styles.settingsItemTitle}>已完成内容库</Text>
          <Text style={styles.muted}>
            {props.session.role === "staff" ? "本分店近一个月" : "按角色范围查看"}
          </Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
    </View>
  );
}

function PersonalSettingsPage(props: { session: Session; onBack?: () => void }) {
  return (
    <View>
      <View style={styles.card}>
        {props.onBack ? (
          <Pressable onPress={props.onBack}>
            <Text style={styles.link}>← 返回</Text>
          </Pressable>
        ) : null}
        <Text style={styles.cardTitle}>个人设置</Text>
        <Text style={styles.muted}>
          {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
        </Text>
      </View>
      <ChangePasswordPage session={props.session} embedded />
    </View>
  );
}

function ChangePasswordPage(props: {
  session: Session;
  onBack?: () => void;
  embedded?: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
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
    <View style={styles.card}>
      {props.onBack ? (
        <Pressable onPress={props.onBack}>
          <Text style={styles.link}>← 返回个人设置</Text>
        </Pressable>
      ) : null}
      <Text style={styles.cardTitle}>{props.embedded ? "修改登录密码" : "修改密码"}</Text>
      <Text style={styles.muted}>请输入当前密码和新密码。</Text>
      <Text style={styles.muted}>当前密码</Text>
      <TextInput
        style={styles.input}
        secureTextEntry
        value={currentPassword}
        onChangeText={setCurrentPassword}
        placeholder="当前密码"
        autoCapitalize="none"
      />
      <Text style={styles.muted}>新密码</Text>
      <TextInput
        style={styles.input}
        secureTextEntry
        value={newPassword}
        onChangeText={setNewPassword}
        placeholder="新密码（至少 6 位）"
        autoCapitalize="none"
      />
      <Text style={styles.muted}>确认新密码</Text>
      <TextInput
        style={styles.input}
        secureTextEntry
        value={confirmPassword}
        onChangeText={setConfirmPassword}
        placeholder="再次输入新密码"
        autoCapitalize="none"
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {message ? <Text style={styles.muted}>{message}</Text> : null}
      <Pressable style={styles.button} onPress={() => void submit()} disabled={busy}>
        <Text style={styles.buttonText}>{busy ? "提交中…" : "保存新密码"}</Text>
      </Pressable>
    </View>
  );
}

function OwnerHome(props: { session: Session }) {
  const [publicId, setPublicId] = useState<string | null>(null);
  useEffect(() => {
    if (props.session.role !== "hotel_owner") return;
    api<{ items: Array<{ hotel_id: string; public_hotel_id: string | null }> }>("/v1/organization/hotel-profile", {
      token: props.session.accessToken,
    })
      .then((data) => {
        const current = data.items.find((item) => item.hotel_id === props.session.hotelId) ?? data.items[0];
        setPublicId(current?.public_hotel_id ?? null);
      })
      .catch(() => setPublicId(null));
  }, [props.session.accessToken, props.session.hotelId, props.session.role]);

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>你好，{props.session.displayName}</Text>
      <Text style={styles.muted}>消息、通讯录和任务按当前身份的可见范围展示。</Text>
      {props.session.role === "hotel_owner" && publicId ? (
        <>
          <Text style={styles.muted}>酒店 ID 由系统分配，生成后不能修改。</Text>
          <Text style={styles.hotelId}>{publicId.toUpperCase()}</Text>
        </>
      ) : null}
    </View>
  );
}

type ManagedAccount = {
  id: string;
  display_name: string;
  login_name?: string | null;
  role: string;
  status: string;
  branch_id?: string | null;
  branch_display_name?: string | null;
  can_reset_password?: boolean;
  can_reset_credentials?: boolean;
  can_delete?: boolean;
  cascade_delete?: boolean;
};

const ACCOUNT_PAGE_SIZE = 8;
const ROLE_RANK: Record<string, number> = {
  hotel_owner: 0,
  branch_admin: 1,
  front_desk: 2,
  staff: 3,
  ai: 4,
};

function avatarText(name: string): string {
  return name.trim().slice(0, 1) || "账";
}

function accountGroupKey(item: ManagedAccount): string {
  return item.branch_display_name?.trim() || (item.role === "hotel_owner" ? "酒店本部" : "未分店");
}

function sortManagedAccounts(rows: ManagedAccount[]): ManagedAccount[] {
  return rows.slice().sort((a, b) => {
    const ga = accountGroupKey(a);
    const gb = accountGroupKey(b);
    if (ga !== gb) return ga.localeCompare(gb, "zh-CN");
    const ra = ROLE_RANK[a.role] ?? 9;
    const rb = ROLE_RANK[b.role] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.display_name.localeCompare(b.display_name, "zh-CN");
  });
}

function filterManagedAccounts(rows: ManagedAccount[], query: string): ManagedAccount[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((item) => {
    const hay = [
      item.display_name,
      item.login_name ?? "",
      ROLE_LABEL[item.role] ?? item.role,
      item.branch_display_name ?? "",
      item.status,
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

function OrgPage(props: { session: Session; activeRegion?: string }) {
  const [hub, setHub] = useState<"menu" | "create" | "list">("menu");
  const region = props.activeRegion ?? "all";
  const ownerInBranch = props.session.role === "hotel_owner" && region !== "all";
  const createHint =
    props.session.role === "branch_admin" || ownerInBranch
      ? "生成服务员 / 前台 / AI"
      : props.session.role === "hotel_owner"
        ? "生成酒店经理"
        : "生成账号";

  if (hub === "create") {
    return (
      <OrgCreatePage
        session={props.session}
        onBack={() => setHub("menu")}
        branchIdOverride={ownerInBranch ? region : undefined}
      />
    );
  }
  if (hub === "list") {
    return (
      <OrgAccountListPage
        session={props.session}
        onBack={() => setHub("menu")}
        branchIdFilter={ownerInBranch ? region : undefined}
      />
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>组织与账号</Text>
      <Text style={styles.muted}>
        {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
        {ownerInBranch ? " · 分店模式" : props.session.role === "hotel_owner" ? " · 全局" : ""}
      </Text>
      <Pressable style={styles.settingsItem} onPress={() => setHub("list")}>
        <View>
          <Text style={styles.settingsItemTitle}>账号列表</Text>
          <Text style={styles.muted}>
            {ownerInBranch ? "本分店账号 · 删除 · 重置" : "删除 · 重置密码 · 重置账号"}
          </Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
      <Pressable style={styles.settingsItem} onPress={() => setHub("create")}>
        <View>
          <Text style={styles.settingsItemTitle}>生成账号</Text>
          <Text style={styles.muted}>{createHint}</Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
    </View>
  );
}

function OrgCreatePage(props: {
  session: Session;
  onBack: () => void;
  /** 老板分店模式：锁定本店建下级 */
  branchIdOverride?: string;
}) {
  const [tick, setTick] = useState(0);
  const [publicId, setPublicId] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [hotelTitle, setHotelTitle] = useState("");
  const [branchHotelName, setBranchHotelName] = useState("");
  const [name, setName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [kind, setKind] = useState<"staff" | "front_desk" | "ai">("staff");
  const [aiKind, setAiKind] = useState<"room" | "front_desk" | "broadcast">("room");
  const [note, setNote] = useState<string | null>(null);
  const ownerInBranch =
    props.session.role === "hotel_owner" && Boolean(props.branchIdOverride);
  const canCreateBranchSubordinates =
    props.session.role === "branch_admin" || ownerInBranch;

  useEffect(() => {
    if (props.session.role !== "hotel_owner" || ownerInBranch) return;
    api<{
      owner_display_name?: string;
      items: Array<{ hotel_id: string; display_name: string; public_hotel_id: string | null }>;
    }>("/v1/organization/hotel-profile", {
      token: props.session.accessToken,
    })
      .then((data) => {
        setOwnerName(data.owner_display_name ?? "");
        const current = data.items.find((item) => item.hotel_id === props.session.hotelId) ?? data.items[0];
        if (current?.display_name) setHotelTitle(current.display_name);
        if (current?.public_hotel_id) setPublicId(current.public_hotel_id);
      })
      .catch((err: unknown) => setNote(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken, props.session.hotelId, props.session.role, ownerInBranch, tick]);

  async function saveHotelId() {
    try {
      const body: {
        hotel_id: string | null;
        display_name?: string;
        hotel_display_name?: string;
      } = { hotel_id: props.session.hotelId };
      if (ownerName.trim()) body.display_name = ownerName.trim();
      if (hotelTitle.trim()) body.hotel_display_name = hotelTitle.trim();
      await api("/v1/organization/hotel-profile", {
        method: "PUT",
        token: props.session.accessToken,
        body,
      });
      setNote("账号设置已保存");
      setTick((n) => n + 1);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "保存失败");
    }
  }

  async function createManaged(role: string, targetBranch: string | null) {
    try {
      const body: {
        display_name: string;
        login_name: string;
        password: string;
        role: string;
        hotel_id: string | null;
        branch_id?: string | null;
        branch_display_name?: string;
        ai_kind?: string;
      } = {
        display_name: name.trim(),
        login_name: loginName.trim(),
        password,
        role,
        hotel_id: props.session.hotelId,
      };
      if (role === "branch_admin") {
        if (!branchHotelName.trim()) {
          setNote("请填写该经理所代表的分店酒店名称");
          return;
        }
        body.branch_display_name = branchHotelName.trim();
      } else {
        body.branch_id = targetBranch;
        if (role === "ai") body.ai_kind = aiKind;
      }
      await api("/v1/organization/accounts", {
        method: "POST",
        token: props.session.accessToken,
        body,
      });
      setName("");
      setLoginName("");
      setPassword("");
      setBranchHotelName("");
      setAiKind("room");
      const label =
        role === "branch_admin"
          ? "酒店经理账号已生成，并已建立其所代表的分店酒店"
          : role === "ai"
            ? aiKind === "front_desk"
              ? "前台 AI 账号已生成"
              : aiKind === "broadcast"
                ? "播报 AI 账号已生成"
                : "客房 AI 账号已生成"
            : role === "front_desk"
              ? "前台账号已生成"
              : "服务员账号已生成";
      setNote(label);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <View style={styles.card}>
      <Pressable onPress={props.onBack}>
        <Text style={styles.link}>← 返回组织与账号</Text>
      </Pressable>
      <Text style={styles.cardTitle}>生成账号</Text>
      {props.session.role === "hotel_owner" && !ownerInBranch ? (
        <>
          <Text style={styles.muted}>老板姓名和酒店名称可以在这里补填。酒店 ID 由系统分配，生成后不能修改。</Text>
          <TextInput style={styles.input} placeholder="老板姓名" value={ownerName} onChangeText={setOwnerName} />
          <TextInput style={styles.input} placeholder="酒店名称" value={hotelTitle} onChangeText={setHotelTitle} />
          <Text style={styles.muted}>酒店 ID</Text>
          <Text style={styles.hotelId}>{publicId ? publicId.toUpperCase() : "正在分配"}</Text>
          <Pressable style={styles.button} onPress={() => void saveHotelId()}>
            <Text style={styles.buttonText}>保存账号设置</Text>
          </Pressable>
          <Text style={styles.muted}>酒店经理代表一间具体的分店酒店。生成经理账号时会同时建立该分店酒店。</Text>
          <TextInput style={styles.input} placeholder="分店酒店名称" value={branchHotelName} onChangeText={setBranchHotelName} />
          <TextInput style={styles.input} placeholder="酒店经理姓名" value={name} onChangeText={setName} />
          <TextInput style={styles.input} placeholder="登录账号" value={loginName} onChangeText={setLoginName} autoCapitalize="none" />
          <TextInput style={styles.input} placeholder="初始密码" value={password} onChangeText={setPassword} secureTextEntry />
          <Pressable style={styles.button} onPress={() => void createManaged("branch_admin", null)}>
            <Text style={styles.buttonText}>生成酒店经理账号</Text>
          </Pressable>
        </>
      ) : null}
      {canCreateBranchSubordinates ? (
        <>
          <Text style={styles.muted}>
            {ownerInBranch
              ? "分店模式下可生成本店服务员、前台与三类 AI。"
              : "在本店生成服务员、前台或 AI 账号。"}
          </Text>
          <View style={styles.modeRow}>
            <Pressable onPress={() => setKind("staff")}>
              <Text style={kind === "staff" ? styles.tabActive : styles.muted}>服务员</Text>
            </Pressable>
            <Pressable onPress={() => setKind("front_desk")}>
              <Text style={kind === "front_desk" ? styles.tabActive : styles.muted}>前台</Text>
            </Pressable>
            <Pressable onPress={() => setKind("ai")}>
              <Text style={kind === "ai" ? styles.tabActive : styles.muted}>AI</Text>
            </Pressable>
          </View>
          {kind === "ai" ? (
            <View style={styles.modeRow}>
              <Pressable onPress={() => setAiKind("room")}>
                <Text style={aiKind === "room" ? styles.tabActive : styles.muted}>客房</Text>
              </Pressable>
              <Pressable onPress={() => setAiKind("front_desk")}>
                <Text style={aiKind === "front_desk" ? styles.tabActive : styles.muted}>前台AI</Text>
              </Pressable>
              <Pressable onPress={() => setAiKind("broadcast")}>
                <Text style={aiKind === "broadcast" ? styles.tabActive : styles.muted}>播报</Text>
              </Pressable>
            </View>
          ) : null}
          <TextInput style={styles.input} placeholder="名称" value={name} onChangeText={setName} />
          <TextInput style={styles.input} placeholder="登录账号" value={loginName} onChangeText={setLoginName} autoCapitalize="none" />
          <TextInput style={styles.input} placeholder="初始密码" value={password} onChangeText={setPassword} secureTextEntry />
          <Pressable
            style={styles.button}
            onPress={() =>
              void createManaged(
                kind,
                ownerInBranch ? props.branchIdOverride ?? null : props.session.branchId,
              )
            }
          >
            <Text style={styles.buttonText}>生成账号</Text>
          </Pressable>
        </>
      ) : null}
      {note ? <Text>{note}</Text> : null}
    </View>
  );
}

function OrgAccountListPage(props: {
  session: Session;
  onBack: () => void;
  branchIdFilter?: string;
}) {
  const [items, setItems] = useState<ManagedAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  async function reload() {
    try {
      const data = await api<{ items: ManagedAccount[] }>("/v1/organization/accounts", {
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

  const filtered = useMemo(
    () => sortManagedAccounts(filterManagedAccounts(items, query)),
    [items, query],
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / ACCOUNT_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (currentPage - 1) * ACCOUNT_PAGE_SIZE,
    currentPage * ACCOUNT_PAGE_SIZE,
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
    const map = new Map<string, ManagedAccount[]>();
    for (const item of pageItems) {
      const key = accountGroupKey(item);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [pageItems]);

  function resetPassword(row: ManagedAccount) {
    const value =
      typeof window !== "undefined"
        ? window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`)
        : null;
    if (!value) return;
    void (async () => {
      setBusy(true);
      setMessage(null);
      setError(null);
      try {
        await api(`/v1/organization/accounts/${row.id}/reset-password`, {
          method: "POST",
          token: props.session.accessToken,
          body: { password: value },
        });
        setMessage(`已重置 ${row.display_name} 的密码`);
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : "重置密码失败");
      } finally {
        setBusy(false);
      }
    })();
  }

  function resetCredentials(row: ManagedAccount) {
    const login =
      typeof window !== "undefined"
        ? window.prompt(`为「${row.display_name}」设置新的登录账号`, row.login_name ?? "")
        : null;
    if (!login) return;
    const password =
      typeof window !== "undefined"
        ? window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`)
        : null;
    if (!password) return;
    void (async () => {
      setBusy(true);
      setMessage(null);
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
    })();
  }

  function removeAccount(row: ManagedAccount) {
    const isManager = row.role === "branch_admin" || row.cascade_delete;
    const first =
      typeof window !== "undefined" ? window.confirm(`确认删除「${row.display_name}」？`) : false;
    if (!first) return;
    const second =
      typeof window !== "undefined"
        ? window.confirm(`再次确认：删除后不可恢复。确定删除「${row.display_name}」？`)
        : false;
    if (!second) return;
    let confirmCascade = false;
    if (isManager) {
      const third =
        typeof window !== "undefined"
          ? window.confirm(
              `最后确认：删除酒店经理「${row.display_name}」将同时删除其下所有服务员和 AI 账号。是否继续？`,
            )
          : false;
      if (!third) return;
      confirmCascade = true;
    }
    void (async () => {
      setBusy(true);
      setMessage(null);
      try {
        const res = await api<{ cascaded_count?: number }>(
          `/v1/organization/accounts/${row.id}/delete`,
          {
            method: "POST",
            token: props.session.accessToken,
            body: { confirm_cascade: confirmCascade },
          },
        );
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
    })();
  }

  return (
    <View style={styles.card}>
      <Pressable onPress={props.onBack}>
        <Text style={styles.link}>← 返回组织与账号</Text>
      </Pressable>
      <Text style={styles.cardTitle}>账号列表</Text>
      <Text style={styles.muted}>
        {props.branchIdFilter
          ? "当前分店模式下仅显示本分店账号。"
          : "按分店归类，可搜索、翻页，并管理下级账号。"}
      </Text>
      <TextInput
        style={styles.input}
        placeholder="搜索姓名 / 登录账号 / 分店 / 角色"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {message ? <Text style={styles.muted}>{message}</Text> : null}
      {groups.map(([group, rows]) => {
        const closed = collapsed[group] === true;
        return (
          <View key={group} style={styles.accountGroup}>
            <Pressable
              style={styles.accountGroupHead}
              onPress={() => setCollapsed((prev) => ({ ...prev, [group]: !closed }))}
            >
              <Text style={styles.settingsItemTitle}>
                {closed ? "▸" : "▾"} {group}
              </Text>
              <Text style={styles.muted}>{rows.length} 人</Text>
            </Pressable>
            {closed
              ? null
              : rows.map((item) => (
                  <View key={item.id} style={styles.accountRow}>
                    <View style={styles.accountMain}>
                      <View style={styles.accountAvatar}>
                        <Text style={styles.accountAvatarText}>{avatarText(item.display_name)}</Text>
                      </View>
                      <View style={styles.accountMeta}>
                        <Text style={styles.settingsItemTitle}>
                          {item.display_name} · {ROLE_LABEL[item.role] ?? item.role}
                        </Text>
                        <Text style={styles.muted}>
                          {item.login_name ?? "—"} · {item.status}
                        </Text>
                      </View>
                    </View>
                    {item.can_reset_password || item.can_reset_credentials || item.can_delete ? (
                      <View style={styles.actionStrip}>
                        {item.can_reset_password ? (
                          <Pressable
                            style={styles.actionChip}
                            disabled={busy}
                            onPress={() => resetPassword(item)}
                          >
                            <Text style={styles.actionChipText}>重置密码</Text>
                          </Pressable>
                        ) : null}
                        {item.can_reset_credentials ? (
                          <Pressable
                            style={styles.actionChip}
                            disabled={busy}
                            onPress={() => resetCredentials(item)}
                          >
                            <Text style={styles.actionChipText}>重置账号</Text>
                          </Pressable>
                        ) : null}
                        {item.can_delete ? (
                          <Pressable
                            style={[styles.actionChip, styles.actionChipDanger]}
                            disabled={busy}
                            onPress={() => removeAccount(item)}
                          >
                            <Text style={styles.actionChipTextDanger}>删除</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : (
                      <Text style={styles.muted}>当前账号</Text>
                    )}
                  </View>
                ))}
          </View>
        );
      })}
      {filtered.length === 0 && !error ? <Text style={styles.muted}>没有匹配的账号</Text> : null}
      {filtered.length > 0 ? (
        <View style={styles.pager}>
          <Pressable
            disabled={currentPage <= 1}
            onPress={() => setPage((n) => Math.max(1, n - 1))}
          >
            <Text style={currentPage <= 1 ? styles.muted : styles.link}>上一页</Text>
          </Pressable>
          <View style={styles.pagerJump}>
            <Text style={styles.muted}>第</Text>
            <TextInput
              style={styles.pagerInput}
              value={pageInput}
              onChangeText={setPageInput}
              onBlur={() => goToPage(pageInput)}
              onSubmitEditing={() => goToPage(pageInput)}
              keyboardType="number-pad"
              returnKeyType="done"
              selectTextOnFocus
            />
            <Text style={styles.muted}>/ {totalPages} 页</Text>
            <Pressable onPress={() => goToPage(pageInput)}>
              <Text style={styles.link}>跳转</Text>
            </Pressable>
            <Text style={styles.muted}>共 {filtered.length} 人</Text>
          </View>
          <Pressable
            disabled={currentPage >= totalPages}
            onPress={() => setPage((n) => Math.min(totalPages, n + 1))}
          >
            <Text style={currentPage >= totalPages ? styles.muted : styles.link}>下一页</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function FinancePage(props: { session: Session }) {
  const [text, setText] = useState("加载中…");
  useEffect(() => {
    api<{ points_balance?: number; money_balance_cents?: string | number }>("/v1/hotel/finance/summary", {
      token: props.session.accessToken,
      query: { hotel_id: props.session.hotelId },
    })
      .then((data) => setText(`积分 ${data.points_balance ?? "-"}，余额（分）${String(data.money_balance_cents ?? "-")}`))
      .catch((err: unknown) => setText(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken, props.session.hotelId]);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>积分与余额</Text>
      <Text>{text}</Text>
    </View>
  );
}

function LlmPage(props: { session: Session }) {
  const [text, setText] = useState("加载中…");
  useEffect(() => {
    api<
      Array<{
        display_name: string;
        model: string;
        endpoint_user?: string;
        endpoint_system_image?: string;
        endpoint_system_video?: string;
        provider: string;
      }>
    >("/v1/system/llm-providers", {
      token: props.session.accessToken,
    })
      .then((rows) =>
        setText(
          rows
            .map((row) => {
              if (row.provider !== "volcano") {
                return `${row.display_name} · ${row.model || "未设置"}`;
              }
              return [
                `${row.display_name}`,
                `  用户端对话：${row.endpoint_user || row.model || "未设置"}`,
                `  系统端图片：${row.endpoint_system_image || "未设置"}`,
                `  系统端视频：${row.endpoint_system_video || "未设置"}`,
              ].join("\n");
            })
            .join("\n"),
        ),
      )
      .catch((err: unknown) => setText(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken]);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>大模型</Text>
      <Text>{text}</Text>
    </View>
  );
}

function AuditPage(props: { session: Session }) {
  const [text, setText] = useState("加载中…");
  useEffect(() => {
    api<{ items?: Array<{ action: string }> } | Array<{ action: string }>>("/v1/audit-logs", {
      token: props.session.accessToken,
      query: { hotel_id: props.session.hotelId },
    })
      .then((data) => {
        const items = Array.isArray(data) ? data : (data.items ?? []);
        setText(items.map((item) => item.action).join("\n") || "暂无审计记录");
      })
      .catch((err: unknown) => setText(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken, props.session.hotelId]);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>审计</Text>
      <Text>{text}</Text>
    </View>
  );
}

function TasksPage(props: { session: Session }) {
  const [text, setText] = useState("加载中…");
  useEffect(() => {
    api<{ items: Array<{ service_code: string; status: string }> }>("/v1/tasks", {
      token: props.session.accessToken,
      query: { hotel_id: props.session.hotelId, branch_id: props.session.branchId },
    })
      .then((data) => setText(data.items.map((item) => `${item.service_code} · ${item.status}`).join("\n") || "当前没有可见任务"))
      .catch((err: unknown) => setText(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId]);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>任务</Text>
      <Text>{text}</Text>
    </View>
  );
}

function ChatPage(props: { session: Session }) {
  const [text, setText] = useState("加载中…");
  useEffect(() => {
    api<Array<{ display_name: string; role: string }>>("/v1/chat/contacts", {
      token: props.session.accessToken,
      query: { hotel_id: props.session.hotelId, branch_id: props.session.branchId },
    })
      .then((rows) => setText(rows.map((row) => `${row.display_name} · ${ROLE_LABEL[row.role] ?? row.role}`).join("\n") || "暂无联系人"))
      .catch((err: unknown) => setText(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId]);
  const hint = useMemo(
    () => (props.session.role === "staff" ? "服务员可以查看 AI 消息，但不能向 AI 发送。" : "按当前身份显示可见联系人。"),
    [props.session.role],
  );
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>聊天</Text>
      <Text style={styles.muted}>{hint}</Text>
      <Text>{text}</Text>
    </View>
  );
}

function PadPage(props: { session: Session }) {
  return <GuestAiSurface session={props.session} onLogout={() => undefined} />;
}

function GuestPage(props: { session: Session }) {
  return <GuestAiSurface session={props.session} onLogout={() => undefined} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f4f1ea" },
  login: { padding: 24, gap: 12 },
  hero: { fontSize: 32, fontWeight: "700", color: "#1f3b57" },
  channel: { letterSpacing: 1, color: "#5c6b7a", marginBottom: 4 },
  channelOnDark: { letterSpacing: 1, color: "#d7e3ee", marginBottom: 4 },
  muted: { color: "#5c6b7a" },
  modeRow: { flexDirection: "row", gap: 16, marginTop: 8 },
  input: {
    backgroundColor: "white",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#d5dbe3",
  },
  button: { backgroundColor: "#1f3b57", borderRadius: 12, padding: 12, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
  error: { color: "#9b2c2c" },
  appHeader: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, backgroundColor: "#1f3b57" },
  title: { color: "white", fontSize: 20, fontWeight: "700" },
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  card: { backgroundColor: "white", borderRadius: 16, padding: 14, gap: 8, marginBottom: 12 },
  cardTitle: { fontSize: 18, fontWeight: "700", color: "#1c2430" },
  settingsItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f6",
    gap: 12,
  },
  settingsItemTitle: { fontSize: 16, fontWeight: "600", color: "#1c2430" },
  accountGroup: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: "#e8eef4",
    borderRadius: 12,
    overflow: "hidden",
  },
  accountGroupHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#f7f9fc",
  },
  accountRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#eef2f6",
    gap: 8,
  },
  accountMain: { flexDirection: "row", alignItems: "center", gap: 10 },
  accountAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#1f3b57",
    alignItems: "center",
    justifyContent: "center",
  },
  accountAvatarText: { color: "white", fontWeight: "700" },
  accountMeta: { flex: 1, gap: 2 },
  actionStrip: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  actionChip: {
    borderRadius: 999,
    backgroundColor: "#e8eef4",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  actionChipDanger: { backgroundColor: "#f8e8e8" },
  actionChipText: { color: "#1f3b57", fontSize: 12, fontWeight: "600" },
  actionChipTextDanger: { color: "#9b2c2c", fontSize: 12, fontWeight: "600" },
  pager: {
    marginTop: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  pagerJump: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
    justifyContent: "center",
    flex: 1,
  },
  pagerInput: {
    width: 56,
    backgroundColor: "white",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#d5dbe3",
    paddingHorizontal: 8,
    paddingVertical: 6,
    textAlign: "center",
  },
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: "#e6ebf0",
    backgroundColor: "white",
    paddingBottom: 8,
  },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  tabText: { color: "#5c6b7a" },
  tabActive: { color: "#1f3b57", fontWeight: "700" },
  link: { color: "#1f3b57", textAlign: "center", marginTop: 8 },
  hotelId: { fontSize: 20, fontWeight: "700", letterSpacing: 1, color: "#1f3b57" },
});
