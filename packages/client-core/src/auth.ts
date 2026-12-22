import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, useApi, useHotelClient, useSessionState } from "./client";
import { clearDrafts } from "./drafts";
import { defaultPage, navForRole, usesWeChatShell, type NavItem } from "./labels";
import { peekLocaleResume, t, tk, useLocale } from "./i18n";
import { readQuickParam } from "./platform";
import {
  sessionFromGuestBind,
  sessionFromLogin,
  type GuestBindResponse,
  type LoginResponse,
  type Session,
} from "./session";

/* ------------------------------------------------------------------ */
/* 登录表单：账号登录 / 注册酒店账号 / 旅客入住码，三端一份逻辑         */
/* ------------------------------------------------------------------ */

export type LoginMode = "account" | "register" | "guest";

export type LoginFields = {
  loginName: string;
  password: string;
  hotelPublicId: string;
  displayName: string;
  hotelName: string;
  confirm: string;
  code: string;
  label: string;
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
};

export type LoginForm = {
  mode: LoginMode;
  setMode: (mode: LoginMode) => void;
  fields: LoginFields;
  setField: (key: keyof LoginFields, value: string) => void;
  busy: boolean;
  error: string | null;
  /** 提交当前模式对应的表单；成功后通过 onEnter 交出登录态 */
  submit: () => Promise<void>;
  /** 当前模式下提交按钮的文案 */
  submitLabel: string;
};

const SUBMIT_LABEL: Record<LoginMode, { idle: string; busy: string }> = {
  account: { idle: tk("登录"), busy: tk("登录中…") },
  register: { idle: tk("注册并进入"), busy: tk("注册中…") },
  guest: { idle: tk("进入客房服务"), busy: tk("绑定中…") },
};

export function useLoginForm(opts: {
  onEnter: (session: Session) => void;
  initialError?: string | null;
}): LoginForm {
  const api = useApi();
  const [mode, setMode] = useState<LoginMode>("account");
  const [fields, setFields] = useState<LoginFields>(EMPTY_FIELDS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(opts.initialError ?? null);
  const { onEnter, initialError } = opts;

  // 快速登录失败的提示来得比表单晚时同步进来
  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  const setField = useCallback((key: keyof LoginFields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  }, []);

  const submit = useCallback(async () => {
    setBusy(true);
    setError(null);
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
        onEnter(sessionFromLogin(res));
      } else if (mode === "register") {
        if (fields.password !== fields.confirm) {
          setError(t("两次输入的密码不一致"));
          return;
        }
        const body: {
          login_name: string;
          password: string;
          display_name?: string;
          hotel_display_name?: string;
        } = {
          login_name: fields.loginName.trim(),
          password: fields.password,
        };
        if (fields.displayName.trim()) body.display_name = fields.displayName.trim();
        if (fields.hotelName.trim()) body.hotel_display_name = fields.hotelName.trim();
        const res = await api<LoginResponse>("/v1/auth/register", {
          method: "POST",
          body,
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
      const fallback = mode === "account" ? t("登录失败") : mode === "register" ? t("注册失败") : t("绑定失败");
      setError(errorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  }, [api, fields, mode, onEnter]);

  const labels = SUBMIT_LABEL[mode];
  return {
    mode,
    setMode,
    fields,
    setField,
    busy,
    error,
    submit,
    submitLabel: t(busy ? labels.busy : labels.idle),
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
};

export function useAppShell(): AppShell {
  const { sessions } = useHotelClient();
  const api = useApi();
  const session = useSessionState();
  const quickAccount = readQuickParam("quick_account");
  const quickView = readQuickParam("quick_view");
  const [quickError, setQuickError] = useState<string | null>(null);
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

  const logout = useCallback(() => {
    clearDrafts(); // 退出登录：清掉未提交的表单草稿
    sessions.set(null);
  }, [sessions]);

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

  const role = session?.role ?? "";
  const locale = useLocale();
  const nav = useMemo(() => (session ? navForRole(role) : []), [session, role, locale]);
  const current = session
    ? nav.some((item) => item.id === page)
      ? page
      : defaultPage(role)
    : page;
  const blocks = useMemo(() => (session ? pageBlocks(role, current) : []), [session, role, current, locale]);
  const pageTitle = nav.find((item) => item.id === current)?.label ?? t("工作台");

  return {
    session,
    phase: quickAccount && !quickError ? "quick-logging-in" : "login",
    quickError,
    quickView,
    enter,
    logout,
    shell: session ? shellKindFor(role) : null,
    nav,
    page: current,
    setPage,
    blocks,
    pageTitle,
  };
}
