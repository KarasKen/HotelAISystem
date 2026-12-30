import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiClientError } from "@hotel/api-client";
import { errorMessage, useApi, useHotelClient, useSessionState } from "./client";
import { clearDrafts } from "./drafts";
import { defaultPage, navForRole, usesWeChatShell, type NavItem } from "./labels";
import { useAppBrandIcon } from "./brand";
import { peekLocaleResume, t, tk, useLocale } from "./i18n";
import {
  forgetSavedLogin,
  listSavedLogins,
  rememberSavedLogin,
  type SavedLogin,
} from "./loginCache";
import { readQuickParam, type KeyValueStorage } from "./platform";
import { useAccountPresence } from "./presence";
import {
  sessionFromGuestBind,
  sessionFromLogin,
  type GuestBindResponse,
  type LoginResponse,
  type Session,
} from "./session";

/* ------------------------------------------------------------------ */
/* 登录表单：账号登录 / 验证码登录 / 注册 / 找回 / 旅客入住码           */
/* ------------------------------------------------------------------ */

export type LoginMode = "account" | "otp" | "register" | "recover" | "guest";

export type LoginFields = {
  loginName: string;
  password: string;
  hotelPublicId: string;
  displayName: string;
  hotelName: string;
  confirm: string;
  code: string;
  label: string;
  email: string;
  phone: string;
  emailCode: string;
  phoneCode: string;
  otpPhone: string;
  otpCode: string;
  recoverChannel: string;
  recoverTarget: string;
  recoverCode: string;
  newPassword: string;
  newPasswordConfirm: string;
};

const EMPTY_FIELDS: LoginFields = {
  loginName: "",
  password: "",
  hotelPublicId: "",
  displayName: "",
  hotelName: "",
  confirm: "",
  code: "",
  label: "",
  email: "",
  phone: "",
  emailCode: "",
  phoneCode: "",
  otpPhone: "",
  otpCode: "",
  recoverChannel: "email",
  recoverTarget: "",
  recoverCode: "",
  newPassword: "",
  newPasswordConfirm: "",
};

export type LoginForm = {
  mode: LoginMode;
  setMode: (mode: LoginMode) => void;
  fields: LoginFields;
  setField: (key: keyof LoginFields, value: string) => void;
  busy: boolean;
  error: string | null;
  notice: string | null;
  /** 提交当前模式对应的表单；成功后通过 onEnter 交出登录态 */
  submit: () => Promise<void>;
  sendRegisterCodes: () => Promise<void>;
  sendOtpCode: () => Promise<void>;
  sendRecoverCode: () => Promise<void>;
  /** 当前模式下提交按钮的文案 */
  submitLabel: string;
  /** 本机记住的账号登录套件，退出后可再选 */
  savedLogins: SavedLogin[];
  applySavedLogin: (id: string) => void;
  forgetSavedLogin: (id: string) => Promise<void>;
};

const SUBMIT_LABEL: Record<LoginMode, { idle: string; busy: string }> = {
  account: { idle: tk("登录"), busy: tk("登录中…") },
  otp: { idle: tk("验证码登录"), busy: tk("登录中…") },
  register: { idle: tk("注册并进入"), busy: tk("注册中…") },
  recover: { idle: tk("重置密码并登录"), busy: tk("提交中…") },
  guest: { idle: tk("进入客房服务"), busy: tk("绑定中…") },
};

export function useLoginForm(opts: {
  onEnter: (session: Session) => void;
  initialError?: string | null;
}): LoginForm {
  const api = useApi();
  const { platform } = useHotelClient();
  const credentialStorage: KeyValueStorage = platform.credentialStorage ?? platform.storage;
  const rememberEnabled = !readQuickParam("quick_account");
  const [mode, setMode] = useState<LoginMode>("account");
  const [fields, setFields] = useState<LoginFields>(EMPTY_FIELDS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(opts.initialError ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savedLogins, setSavedLogins] = useState<SavedLogin[]>(() =>
    rememberEnabled ? listSavedLogins(credentialStorage) : [],
  );
  const { onEnter, initialError } = opts;

  // 下次打开登录页时带上最近一套，其余的留给用户点选
  useEffect(() => {
    if (!rememberEnabled) return;
    const latest = listSavedLogins(credentialStorage)[0];
    if (!latest) return;
    setFields((prev) =>
      prev.loginName || prev.password || prev.hotelPublicId
        ? prev
        : {
            ...prev,
            loginName: latest.loginName,
            password: latest.password,
            hotelPublicId: latest.hotelPublicId,
          },
    );
  }, [credentialStorage, rememberEnabled]);

  // 快速登录失败的提示来得比表单晚时同步进来
  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  const setField = useCallback((key: keyof LoginFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  }, []);

  const sendCode = useCallback(
    async (channel: "email" | "sms", target: string, purpose: "register" | "login" | "recover") => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await api("/v1/auth/verification/send", {
          method: "POST",
          body: { channel, target, purpose },
          auth: "none",
        });
        setNotice(channel === "email" ? t("邮箱验证码已发送") : t("短信验证码已发送"));
      } catch (err) {
        setError(errorMessage(err, t("验证码发送失败")));
      } finally {
        setBusy(false);
      }
    },
    [api],
  );

  const sendRegisterCodes = useCallback(async () => {
    if (!fields.email.trim() || !fields.phone.trim()) {
      setError(t("请先填写邮箱和带国家区号的手机号"));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api("/v1/auth/verification/send", {
        method: "POST",
        body: { channel: "email", target: fields.email.trim(), purpose: "register" },
        auth: "none",
      });
      await api("/v1/auth/verification/send", {
        method: "POST",
        body: { channel: "sms", target: fields.phone.trim(), purpose: "register" },
        auth: "none",
      });
      setNotice(t("邮箱和短信验证码都已发送"));
    } catch (err) {
      setError(errorMessage(err, t("验证码发送失败")));
    } finally {
      setBusy(false);
    }
  }, [api, fields.email, fields.phone]);

  const sendOtpCode = useCallback(async () => {
    if (!fields.otpPhone.trim()) {
      setError(t("请填写带国家区号的手机号"));
      return;
    }
    await sendCode("sms", fields.otpPhone.trim(), "login");
  }, [fields.otpPhone, sendCode]);

  const sendRecoverCode = useCallback(async () => {
    if (!fields.recoverTarget.trim()) {
      setError(fields.recoverChannel === "email" ? t("请填写邮箱") : t("请填写带国家区号的手机号"));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api("/v1/auth/recover/start", {
        method: "POST",
        body: {
          channel: fields.recoverChannel === "sms" ? "sms" : "email",
          target: fields.recoverTarget.trim(),
        },
        auth: "none",
      });
      setNotice(t("如果账号存在，验证码已发送"));
    } catch (err) {
      setError(errorMessage(err, t("验证码发送失败")));
    } finally {
      setBusy(false);
    }
  }, [api, fields.recoverChannel, fields.recoverTarget]);

  const submit = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "account") {
        // client=hotel：酒店侧各端只认酒店账号，系统管理员 / 运营账号从这里登不进来
        const body: { login_name: string; password: string; hotel_id?: string; client: "hotel" } = {
          login_name: fields.loginName.trim(),
          password: fields.password,
          client: "hotel",
        };
        if (fields.hotelPublicId.trim()) body.hotel_id = fields.hotelPublicId.trim();
        const res = await api<LoginResponse>("/v1/auth/login", {
          method: "POST",
          body,
          auth: "none",
        });
        if (rememberEnabled) {
          setSavedLogins(
            rememberSavedLogin(credentialStorage, {
              loginName: fields.loginName,
              password: fields.password,
              hotelPublicId: fields.hotelPublicId,
            }),
          );
        }
        onEnter(sessionFromLogin(res));
      } else if (mode === "otp") {
        const res = await api<LoginResponse>("/v1/auth/login-otp", {
          method: "POST",
          body: { phone_e164: fields.otpPhone.trim(), code: fields.otpCode.trim(), client: "hotel" },
          auth: "none",
        });
        onEnter(sessionFromLogin(res));
      } else if (mode === "register") {
        if (fields.password !== fields.confirm) {
          setError(t("两次输入的密码不一致"));
          return;
        }
        const body: {
          email: string;
          phone_e164: string;
          email_code?: string;
          phone_code?: string;
          password: string;
          display_name?: string;
          hotel_display_name?: string;
        } = {
          email: fields.email.trim(),
          phone_e164: fields.phone.trim(),
          password: fields.password,
        };
        if (fields.emailCode.trim()) body.email_code = fields.emailCode.trim();
        if (fields.phoneCode.trim()) body.phone_code = fields.phoneCode.trim();
        if (fields.displayName.trim()) body.display_name = fields.displayName.trim();
        if (fields.hotelName.trim()) body.hotel_display_name = fields.hotelName.trim();
        const res = await api<LoginResponse>("/v1/auth/register", {
          method: "POST",
          body,
          auth: "none",
        });
        onEnter(sessionFromLogin(res));
      } else if (mode === "recover") {
        if (fields.newPassword !== fields.newPasswordConfirm) {
          setError(t("两次输入的密码不一致"));
          return;
        }
        const res = await api<LoginResponse>("/v1/auth/recover/confirm", {
          method: "POST",
          body: {
            channel: fields.recoverChannel === "sms" ? "sms" : "email",
            target: fields.recoverTarget.trim(),
            code: fields.recoverCode.trim(),
            new_password: fields.newPassword,
          },
          auth: "none",
        });
        onEnter(sessionFromLogin(res));
      } else {
        const res = await api<GuestBindResponse>("/v1/guest-bindings/consume", {
          method: "POST",
          body: {
            code: fields.code.trim(),
            guest_label: fields.label.trim() || undefined,
          },
          auth: "none",
        });
        onEnter(sessionFromGuestBind(res, fields.label));
      }
    } catch (err) {
      const fallback =
        mode === "register"
          ? t("注册失败")
          : mode === "guest"
            ? t("绑定失败")
            : mode === "recover"
              ? t("找回失败")
              : t("登录失败");
      setError(errorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  }, [api, credentialStorage, fields, mode, onEnter, rememberEnabled]);

  const applySavedLogin = useCallback(
    (id: string) => {
      const picked = savedLogins.find((item) => item.id === id);
      if (!picked) return;
      setMode("account");
      setFields((prev) => ({
        ...prev,
        loginName: picked.loginName,
        password: picked.password,
        hotelPublicId: picked.hotelPublicId,
      }));
      setError(null);
    },
    [savedLogins],
  );

  const forgetSaved = useCallback(
    async (id: string) => {
      const ok = await Promise.resolve(platform.ui.confirm(t("从本机删除这组登录信息？")));
      if (!ok) return;
      setSavedLogins(forgetSavedLogin(credentialStorage, id));
    },
    [credentialStorage, platform.ui],
  );

  const labels = SUBMIT_LABEL[mode];
  return {
    mode,
    setMode,
    fields,
    setField,
    busy,
    error,
    notice,
    submit,
    sendRegisterCodes,
    sendOtpCode,
    sendRecoverCode,
    submitLabel: t(busy ? labels.busy : labels.idle),
    savedLogins,
    applySavedLogin,
    forgetSavedLogin: forgetSaved,
  };
}

/* ------------------------------------------------------------------ */
/* 应用壳：登录态、快速登录、退出、导航与页面路由规则                   */
/* ------------------------------------------------------------------ */

/** 同一账号角色进入后的壳类型 */
export type ShellKind = "wechat" | "ai" | "guest" | "nav";

export function shellKindFor(role: string): ShellKind {
  if (usesWeChatShell(role)) return "wechat";
  if (role === "ai") return "ai";
  if (role === "guest") return "guest";
  return "nav";
}

/** 导航页对应要渲染的业务块（两端用各自 UI 渲染同一组块） */
export type PageBlock =
  | "org"
  | "rooms"
  | "config"
  | "finance"
  | "billing"
  | "llm"
  | "settings"
  | "audit"
  | "tasks"
  | "home"
  | "chat"
  | "pad"
  | "guest";

/** 「服务目录 / 知识 / AI 配置」占位页文案（两端共用）；取值时按当前语言翻译，UI 直接渲染 */
export const CONFIG_PAGE_COPY = {
  get title(): string {
    return t("服务目录 / 知识 / AI 配置");
  },
  get body(): string {
    return t("在此维护本权限范围内已发布的服务、知识和 AI 配置。草稿发布后才会进入运行快照。");
  },
};

/** 页面 → 业务块：哪个页面展示哪些内容，只在这里定义一份 */
export function pageBlocks(role: string, page: string): PageBlock[] {
  switch (page) {
    case "org":
      return ["org"];
    case "rooms":
      return ["rooms"];
    case "config":
      return ["config"];
    case "finance":
      return ["finance"];
    case "billing":
      return ["billing"];
    case "llm":
      return ["llm"];
    case "profile":
    case "security":
      return ["settings"];
    case "audit":
      return ["audit"];
    case "tasks":
      return ["tasks"];
    case "workbench": {
      const blocks: PageBlock[] = ["home", "tasks"];
      if (role === "hotel_owner" || role === "hotel_vp" || role === "branch_admin") blocks.push("chat");
      return blocks;
    }
    case "home":
      return ["home", "tasks"];
    case "chat":
      return ["chat"];
    case "pad":
      return ["pad"];
    case "guest":
      return ["guest"];
    default:
      return ["home"];
  }
}

/** 无登录态时应显示什么 */
export type AuthPhase = "quick-logging-in" | "login";

export type AppShell = {
  /** 当前登录态；null 表示需要登录（见 phase） */
  session: Session | null;
  phase: AuthPhase;
  /** 快速登录失败信息（交给登录表单展示） */
  quickError: string | null;
  /** URL 参数 quick_view（如 settings），原生端无此参数 */
  quickView: string | null;
  enter: (session: Session) => void;
  logout: () => void;
  shell: ShellKind | null;
  nav: NavItem[];
  page: string;
  setPage: (page: string) => void;
  blocks: PageBlock[];
  pageTitle: string;
  entitlementReason: string | null;
  updateNotice: {
    force: boolean;
    current: string;
    latest: string;
    notes: string | null;
    /** 有安装包或网页可刷新时，才能点更新 */
    canInstall: boolean;
    phase: "idle" | "working" | "failed";
  } | null;
  applyUpdate: () => void;
  reloadApp: () => void;
  brandIconUrl: string | null;
};

export function useAppShell(): AppShell {
  const { sessions, appPlatform, platform, baseUrl } = useHotelClient();
  const api = useApi();
  const session = useSessionState();
  useAccountPresence(session);
  const brandIcon = useAppBrandIcon();
  const quickAccount = readQuickParam("quick_account");
  const quickView = readQuickParam("quick_view");
  const [quickError, setQuickError] = useState<string | null>(null);
  const [entitlementReason, setEntitlementReason] = useState<string | null>(null);
  const [entitlementAllowed, setEntitlementAllowed] = useState(true);
  const [updateNotice, setUpdateNotice] = useState<AppShell["updateNotice"]>(null);
  const updatePackageRef = useRef<{ url: string; sha256: string | null } | null>(null);
  const updateStartedRef = useRef(false);
  const [page, setPage] = useState(() => {
    const role = sessions.get()?.role ?? "guest";
    return peekLocaleResume() && navForRole(role).some((item) => item.id === "profile")
      ? "profile"
      : defaultPage(role);
  });

  const enter = useCallback(
    (next: Session) => {
      sessions.set(next);
      setPage(defaultPage(next.role));
    },
    [sessions],
  );

  const logoutBusy = useRef(false);
  const logout = useCallback(() => {
    void (async () => {
      if (logoutBusy.current) return;
      const current = sessions.get();
      // AI 账号挂在客房 Pad 上，退出必须核对登录密码，避免客人误触
      if (current?.role === "ai") {
        logoutBusy.current = true;
        try {
          const ask =
            platform.ui.promptPassword?.bind(platform.ui) ??
            ((message: string) => platform.ui.prompt(message));
          const password = await Promise.resolve(ask(t("退出前请输入登录密码")));
          if (password == null) return;
          if (!password) {
            await Promise.resolve(platform.ui.alert(t("退出失败"), t("请输入登录密码")));
            return;
          }
          try {
            await api("/v1/auth/verify-password", { method: "POST", body: { password } });
          } catch (err) {
            await Promise.resolve(platform.ui.alert(t("退出失败"), errorMessage(err, t("密码不正确"))));
            return;
          }
        } finally {
          logoutBusy.current = false;
        }
      }
      clearDrafts(); // 退出登录：清掉未提交的表单草稿
      sessions.set(null);
    })();
  }, [api, platform, sessions]);

  useEffect(() => {
    if (!quickAccount) return;
    let cancelled = false;
    api<LoginResponse>("/v1/auth/quick-login", {
      method: "POST",
      body: { account_id: quickAccount },
      auth: "none",
    })
      .then((res) => {
        if (!cancelled) enter(sessionFromLogin(res));
      })
      .catch((err: unknown) => {
        if (!cancelled) setQuickError(errorMessage(err, t("快速登录失败")));
      });
    return () => {
      cancelled = true;
    };
    // quickAccount 来自 URL，进程内不变
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAccount]);

  const applyUpdate = useCallback(() => {
    const notice = updateNotice;
    if (!notice || notice.phase === "working") return;
    const pkg = updatePackageRef.current;
    const install = platform.installUpdate;
    if (!install || !pkg) {
      if (typeof location !== "undefined" && typeof location.reload === "function") location.reload();
      return;
    }
    updateStartedRef.current = true;
    setUpdateNotice({ ...notice, phase: "working" });
    void install(pkg).catch(() => {
      setUpdateNotice((current) => (current ? { ...current, phase: "failed" } : current));
    });
  }, [platform, updateNotice]);

  useEffect(() => {
    let cancelled = false;
    const currentVersion = platform.appVersion ?? CLIENT_APP_VERSION;
    const check = () => {
      api<{
        update_available?: boolean;
        force?: boolean;
        latest_version?: string;
        notes?: string | null;
        package_url?: string | null;
        sha256?: string | null;
      }>("/v1/app/release", { query: { platform: appPlatform, version: currentVersion }, auth: "none" })
        .then((res) => {
          if (cancelled) return;
          if (!res.update_available) {
            setUpdateNotice(null);
            return;
          }
          const path = res.package_url ?? null;
          const root = baseUrl().replace(/\/$/, "");
          updatePackageRef.current = path
            ? { url: /^https?:\/\//i.test(path) ? path : `${root}${path}`, sha256: res.sha256 ?? null }
            : null;
          const canInstall = appPlatform === "web" || Boolean(platform.installUpdate && updatePackageRef.current);
          setUpdateNotice((current) => ({
            force: Boolean(res.force),
            current: currentVersion,
            latest: res.latest_version ?? currentVersion,
            notes: res.notes ?? null,
            canInstall,
            phase: current && current.latest === res.latest_version ? current.phase : "idle",
          }));
        })
        .catch(() => {
          /* 版本检查失败不挡使用 */
        });
    };
    check();
    const timer = setInterval(check, 5 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, appPlatform, baseUrl, platform.appVersion, platform.installUpdate]);

  // 手机和电脑发现可安装的新版本就自动下载并拉起系统安装；网页仍由用户点更新
  useEffect(() => {
    if (appPlatform === "web") return;
    if (!updateNotice?.canInstall || updateNotice.phase !== "idle") return;
    if (updateStartedRef.current) return;
    applyUpdate();
  }, [appPlatform, applyUpdate, updateNotice]);

  useEffect(() => {
    if (!session || session.kind === "guest" || !session.hotelOwnerId) {
      setEntitlementAllowed(true);
      setEntitlementReason(null);
      return;
    }
    let cancelled = false;
    const load = () => {
      api<{ allowed?: boolean; reason?: string | null }>("/v1/billing/entitlement")
        .then((res) => {
          if (cancelled) return;
          setEntitlementAllowed(res.allowed !== false);
          setEntitlementReason(res.allowed === false ? (res.reason ?? t("酒店尚未开通平台服务")) : null);
        })
        .catch((err: unknown) => {
          // 只有服务端明确拒绝才算未开通。断网或服务端故障时保持原状，不把人赶出正常页面
          const refused = err instanceof ApiClientError && err.status >= 400 && err.status < 500;
          if (!cancelled && refused) {
            setEntitlementAllowed(false);
            setEntitlementReason(t("酒店尚未开通平台服务"));
          }
        });
    };
    load();
    const timer = setInterval(load, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, session]);

  const role = session?.role ?? "";
  const locale = useLocale();
  const unpaidHotel = Boolean(
    session && session.kind !== "guest" && session.hotelOwnerId && !entitlementAllowed,
  );
  const unpaidOwner = unpaidHotel && role === "hotel_owner";
  const nav = useMemo(() => {
    if (!session) return [];
    const items = navForRole(role);
    if (!unpaidHotel) return items;
    if (unpaidOwner) return items.filter((item) => item.id === "billing" || item.id === "profile");
    return items.filter((item) => item.id === "profile");
  }, [session, role, locale, unpaidHotel, unpaidOwner]);
  const current = session
    ? unpaidHotel
      ? unpaidOwner
        ? page === "profile"
          ? "profile"
          : "billing"
        : "profile"
      : nav.some((item) => item.id === page)
        ? page
        : defaultPage(role)
    : page;
  const blocks = useMemo(() => (session ? pageBlocks(role, current) : []), [session, role, current, locale]);
  const pageTitle = nav.find((item) => item.id === current)?.label ?? t("工作台");

  const reloadApp = useCallback(() => {
    if (typeof location !== "undefined" && typeof location.reload === "function") location.reload();
  }, []);

  return {
    session,
    phase: quickAccount && !quickError ? "quick-logging-in" : "login",
    quickError,
    quickView,
    enter,
    logout,
    shell: session ? (unpaidHotel ? "nav" : shellKindFor(role)) : null,
    nav,
    page: current,
    setPage,
    blocks,
    pageTitle,
    entitlementReason: session && !entitlementAllowed ? entitlementReason : null,
    updateNotice,
    applyUpdate,
    reloadApp,
    brandIconUrl: brandIcon.url,
  };
}

export const CLIENT_APP_VERSION = "0.0.11";
