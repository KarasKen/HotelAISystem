/** 全端共用的文案/标签/格式化。UI 只负责摆放，不再各端复制一份。 */
import { t, tk } from "./i18n";

export const ROLE_LABEL: Record<string, string> = {
  system_admin: tk("系统管理员"),
  ops_admin: tk("运营管理员"),
  sub_ops_admin: tk("子运营管理员"),
  hotel_owner: tk("酒店老板"),
  hotel_vp: tk("副总"),
  branch_admin: tk("酒店经理"),
  staff: tk("服务员"),
  front_desk: tk("前台"),
  ai: "AI",
  guest: tk("旅客"),
};

export function roleLabel(role: string): string {
  const label = ROLE_LABEL[role];
  return label ? t(label) : role;
}

export const AI_KIND_LABEL: Record<string, string> = {
  room: tk("客房 AI"),
  front_desk: tk("前台 AI"),
  broadcast: tk("播报 AI"),
};

export function aiRoleLabel(aiKind?: string | null): string {
  if (aiKind && AI_KIND_LABEL[aiKind]) return t(AI_KIND_LABEL[aiKind]!);
  return "AI";
}

/** 任务看板/播报用的服务名 */
export const SERVICE_LABEL: Record<string, string> = {
  delivery: tk("客房送物"),
  cleaning: tk("客房清扫"),
  dining: tk("餐饮"),
  guest_service: tk("客房服务"),
  repair: tk("维修报修"),
  question: tk("酒店咨询"),
};

export function serviceLabel(code: string): string {
  const label = SERVICE_LABEL[code];
  return label ? t(label) : code;
}

export const STATUS_LABEL: Record<string, string> = {
  pending_confirm: tk("待确认"),
  pending_accept: tk("待接单"),
  in_service: tk("服务中"),
  manual_handle: tk("人工处理"),
  pending_review: tk("待评价"),
  completed: tk("已完成"),
  closed: tk("已关闭"),
};

export function statusLabel(status: string): string {
  const label = STATUS_LABEL[status];
  return label ? t(label) : status;
}

/** 视为「进行中」的任务状态 */
export const OPEN_TASK_STATUS = new Set([
  "pending_confirm",
  "pending_accept",
  "in_service",
  "manual_handle",
  "pending_review",
]);

/** 服务端写死的中文系统文案（群名、空会话占位、语音消息正文），按当前语言显示 */
const SYSTEM_TEXT: Record<string, string> = {
  全员群: tk("全员群"),
  经理群: tk("经理群"),
  副总群: tk("副总群"),
  分店: tk("分店"),
  群聊: tk("群聊"),
  会话: tk("会话"),
  暂无消息: tk("暂无消息"),
  人员沟通: tk("人员沟通"),
};

export function systemText(text: string): string {
  const exact = SYSTEM_TEXT[text];
  if (exact) return t(exact);
  const branchGroup = text.match(/^(.+) · 分店群$/);
  if (branchGroup?.[1]) return t("{branch} · 分店群", { branch: systemText(branchGroup[1]) });
  const voice = text.match(/^语音 (\d+)″$/);
  if (voice?.[1]) return t("语音 {sec}″", { sec: voice[1] });
  return text;
}

export function avatarText(name: string, fallback = t("聊")): string {
  return name.trim().slice(0, 1) || fallback;
}

export function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d} ${formatTime(value)}`;
}

/** 任务看板角色分档：只有这些角色能接单/完成 */
export function canActOnTasks(role: string): boolean {
  return (
    role === "staff" ||
    role === "branch_admin" ||
    role === "hotel_owner" ||
    role === "hotel_vp" ||
    role === "front_desk"
  );
}

export function usesWeChatShell(role: string): boolean {
  return (
    role === "hotel_owner" ||
    role === "hotel_vp" ||
    role === "branch_admin" ||
    role === "staff" ||
    role === "front_desk"
  );
}

/** 老板或副总：组织管理类能力 */
export function isHotelElevated(role: string): boolean {
  return role === "hotel_owner" || role === "hotel_vp";
}

export function isPlatformRole(role: string): boolean {
  return role === "system_admin" || role === "ops_admin" || role === "sub_ops_admin";
}

export type NavItem = { id: string; label: string; shortLabel: string };

function nav(id: string, label: string, shortLabel = label): NavItem {
  return { id, label, shortLabel };
}

/** 侧栏/底栏导航：网页取 label，窄屏取 shortLabel，条目与权限只此一份 */
export function navForRole(role: string): NavItem[] {
  switch (role) {
    case "system_admin":
    case "ops_admin":
      return [
        nav("home", t("工作台")),
        nav("org", t("组织与账号"), t("组织")),
        nav("llm", t("大模型"), t("模型")),
        nav("profile", t("个人设置"), t("设置")),
        nav("audit", t("审计")),
      ];
    case "sub_ops_admin":
      return [
        nav("home", t("工作台")),
        nav("org", t("组织与账号"), t("组织")),
        nav("profile", t("个人设置"), t("设置")),
        nav("audit", t("审计")),
      ];
    case "hotel_owner":
      return [
        nav("workbench", t("工作台")),
        nav("org", t("组织与账号"), t("组织")),
        nav("rooms", t("房间与设备"), t("房间")),
        nav("config", t("服务配置"), t("配置")),
        nav("tasks", t("任务")),
        nav("chat", t("聊天")),
        nav("finance", t("积分与余额"), t("财务")),
        nav("billing", t("订阅与付费"), t("付费")),
        nav("profile", t("个人设置"), t("设置")),
      ];
    case "hotel_vp":
      return [
        nav("workbench", t("工作台")),
        nav("org", t("组织与账号"), t("组织")),
        nav("rooms", t("房间与设备"), t("房间")),
        nav("config", t("服务配置"), t("配置")),
        nav("tasks", t("任务")),
        nav("chat", t("聊天")),
        nav("profile", t("个人设置"), t("设置")),
      ];
    case "branch_admin":
      return [
        nav("workbench", t("工作台")),
        nav("org", t("本店账号"), t("账号")),
        nav("rooms", t("房间与设备"), t("房间")),
        nav("config", t("服务配置"), t("配置")),
        nav("tasks", t("任务")),
        nav("chat", t("聊天")),
        nav("profile", t("个人设置"), t("设置")),
      ];
    case "staff":
      return [nav("tasks", t("任务")), nav("chat", t("聊天")), nav("profile", t("个人设置"), t("设置"))];
    case "front_desk":
      return [
        nav("workbench", t("工作台")),
        nav("tasks", t("任务")),
        nav("chat", t("聊天")),
        nav("profile", t("个人设置"), t("设置")),
      ];
    case "ai":
      return [nav("pad", t("客房"))];
    case "guest":
      return [nav("guest", t("服务"))];
    default:
      return [nav("home", t("工作台"))];
  }
}

export function defaultPage(role: string): string {
  return navForRole(role)[0]?.id ?? "home";
}
