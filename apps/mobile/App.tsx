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

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [page, setPage] = useState("home");

  function enter(next: Session) {
    rememberMobileAuth(
      next.refreshToken
        ? { accessToken: next.accessToken, refreshToken: next.refreshToken }
        : { accessToken: next.accessToken },
    );
    setSession(next);
    setPage(defaultPage(next.role));
  }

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
        return updated;
      });
    });
  }, []);

  if (!session) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <LoginScreen onEnter={enter} />
      </SafeAreaView>
    );
  }

  if (usesWeChatShell(session.role)) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <MobileWeChat
          session={session}
          onLogout={() => {
            rememberMobileAuth(null);
            setSession(null);
          }}
          settings={
            <View>
              <OwnerHome session={session} />
              {session.role === "hotel_owner" || session.role === "branch_admin" ? <OrgPage session={session} /> : null}
              {session.role === "ai" ? <PadPage session={session} /> : null}
            </View>
          }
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
            rememberMobileAuth(null);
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

function OrgPage(props: { session: Session }) {
  const [text, setText] = useState("加载中…");
  const [tick, setTick] = useState(0);
  const [publicId, setPublicId] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [hotelTitle, setHotelTitle] = useState("");
  const [branchHotelName, setBranchHotelName] = useState("");
  const [name, setName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [kind, setKind] = useState<"staff" | "ai">("staff");
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    api<{ items: Array<{ display_name: string; role: string }> }>("/v1/organization/accounts", {
      token: props.session.accessToken,
      query: { hotel_id: props.session.hotelId },
    })
      .then((data) => setText(data.items.map((item) => `${item.display_name} · ${ROLE_LABEL[item.role] ?? item.role}`).join("\n") || "暂无账号"))
      .catch((err: unknown) => setText(err instanceof Error ? err.message : "加载失败"));
  }, [props.session.accessToken, props.session.hotelId, tick]);

  useEffect(() => {
    if (props.session.role !== "hotel_owner") return;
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
  }, [props.session.accessToken, props.session.hotelId, props.session.role, tick]);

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
      setNote(role === "branch_admin" ? "酒店经理账号已生成，并已建立其所代表的分店酒店" : "账号已生成");
      setTick((n) => n + 1);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "创建失败");
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>组织与账号</Text>
      {props.session.role === "hotel_owner" ? (
        <>
          <Text style={styles.muted}>老板姓名和酒店名称可以在这里补填。酒店 ID 由系统分配，生成后不能修改，酒店账号只能查看。</Text>
          <TextInput style={styles.input} placeholder="老板姓名" value={ownerName} onChangeText={setOwnerName} />
          <TextInput style={styles.input} placeholder="酒店名称" value={hotelTitle} onChangeText={setHotelTitle} />
          <Text style={styles.muted}>酒店 ID</Text>
          <Text style={styles.hotelId}>{publicId ? publicId.toUpperCase() : "正在分配"}</Text>
          <Text style={styles.muted}>下级账号登录时使用这个酒店 ID。</Text>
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
      {props.session.role === "branch_admin" ? (
        <>
          <Text style={styles.muted}>在本店生成服务员或 AI 账号。</Text>
          <View style={styles.modeRow}>
            <Pressable onPress={() => setKind("staff")}>
              <Text style={kind === "staff" ? styles.tabActive : styles.muted}>服务员</Text>
            </Pressable>
            <Pressable onPress={() => setKind("ai")}>
              <Text style={kind === "ai" ? styles.tabActive : styles.muted}>AI 账号</Text>
            </Pressable>
          </View>
          <TextInput style={styles.input} placeholder="名称" value={name} onChangeText={setName} />
          <TextInput style={styles.input} placeholder="登录账号" value={loginName} onChangeText={setLoginName} autoCapitalize="none" />
          <TextInput style={styles.input} placeholder="初始密码" value={password} onChangeText={setPassword} secureTextEntry />
          <Pressable style={styles.button} onPress={() => void createManaged(kind, props.session.branchId)}>
            <Text style={styles.buttonText}>生成账号</Text>
          </Pressable>
        </>
      ) : null}
      {note ? <Text>{note}</Text> : null}
      <Text>{text}</Text>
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
    api<Array<{ display_name: string; model: string }>>("/v1/system/llm-providers", {
      token: props.session.accessToken,
    })
      .then((rows) => setText(rows.map((row) => `${row.display_name} · ${row.model || "未设置"}`).join("\n")))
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
  const [text, setText] = useState("");
  const [result, setResult] = useState("");
  async function send() {
    try {
      const res = await api<unknown>("/v1/ai/turns", {
        method: "POST",
        token: props.session.accessToken,
        body: { hotel_id: props.session.hotelId, branch_id: props.session.branchId, text },
      });
      setResult(JSON.stringify(res));
    } catch (err) {
      setResult(err instanceof Error ? err.message : "发送失败");
    }
  }
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>客房服务</Text>
      <TextInput style={styles.input} placeholder="输入需求" value={text} onChangeText={setText} />
      <Pressable style={styles.button} onPress={() => void send()}>
        <Text style={styles.buttonText}>发送</Text>
      </Pressable>
      {result ? <Text>{result}</Text> : null}
    </View>
  );
}

function GuestPage(props: { session: Session }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>远程服务</Text>
      <Text>已绑定当前住次。</Text>
      <Text style={styles.muted}>住次：{props.session.stayId ?? "-"}</Text>
      <Text style={styles.muted}>房间：{props.session.roomId ?? "-"}</Text>
    </View>
  );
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
