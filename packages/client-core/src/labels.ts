/** 全端共用的文案/标签/格式化。UI 只负责摆放，不再各端复制一份。 */

export const ROLE_LABEL: Record<string, string> = {
  system_admin: "系统管理员",
  ops_admin: "运营管理员",
  sub_ops_admin: "子运营管理员",
  hotel_owner: "酒店老板",
  hotel_vp: "副总",
  branch_admin: "酒店经理",
  staff: "服务员",
  front_desk: "前台",
  ai: "AI",
  guest: "旅客",
};

export function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

export const AI_KIND_LABEL: Record<string, string> = {
  room: "客房 AI",
  front_desk: "前台 AI",
  broadcast: "播报 AI",
};

export function aiRoleLabel(aiKind?: string | null): string {
  if (aiKind && AI_KIND_LABEL[aiKind]) return AI_KIND_LABEL[aiKind]!;
  return "AI";
}

/** 任务看板/播报用的服务名 */
export const SERVICE_LABEL: Record<string, string> = {
  delivery: "客房送物",
  cleaning: "客房清扫",
  dining: "餐饮",
  guest_service: "客房服务",
  repair: "维修报修",
  question: "酒店咨询",
};

export function serviceLabel(code: string): string {
  return SERVICE_LABEL[code] ?? code;
}

export const STATUS_LABEL: Record<string, string> = {
  pending_confirm: "待确认",
  pending_accept: "待接单",
  in_service: "服务中",
  manual_handle: "人工处理",
  pending_review: "待评价",
  completed: "已完成",
  closed: "已关闭",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

/** 视为「进行中」的任务状态 */
export const OPEN_TASK_STATUS = new Set([
  "pending_confirm",
  "pending_accept",
  "in_service",
  "manual_handle",
  "pending_review",
]);

export function avatarText(name: string, fallback = "聊"): string {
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
        nav("home", "工作台"),
        nav("org", "组织与账号", "组织"),
        nav("llm", "大模型", "模型"),
        nav("profile", "个人设置", "设置"),
        nav("audit", "审计"),
      ];
    case "sub_ops_admin":
      return [
        nav("home", "工作台"),
        nav("org", "组织与账号", "组织"),
        nav("profile", "个人设置", "设置"),
        nav("audit", "审计"),
      ];
    case "hotel_owner":
      return [
        nav("workbench", "工作台"),
        nav("org", "组织与账号", "组织"),
        nav("rooms", "房间与设备", "房间"),
        nav("config", "服务配置", "配置"),
        nav("tasks", "任务"),
        nav("chat", "聊天"),
        nav("finance", "积分与余额", "财务"),
        nav("profile", "个人设置", "设置"),
      ];
    case "hotel_vp":
      return [
        nav("workbench", "工作台"),
        nav("org", "组织与账号", "组织"),
        nav("rooms", "房间与设备", "房间"),
        nav("config", "服务配置", "配置"),
        nav("tasks", "任务"),
        nav("chat", "聊天"),
        nav("profile", "个人设置", "设置"),
      ];
    case "branch_admin":
      return [
        nav("workbench", "工作台"),
        nav("org", "本店账号", "账号"),
        nav("rooms", "房间与设备", "房间"),
        nav("config", "服务配置", "配置"),
        nav("tasks", "任务"),
        nav("chat", "聊天"),
        nav("profile", "个人设置", "设置"),
      ];
    case "staff":
      return [nav("tasks", "任务"), nav("chat", "聊天"), nav("profile", "个人设置", "设置")];
    case "front_desk":
      return [
        nav("workbench", "工作台"),
        nav("tasks", "任务"),
        nav("chat", "聊天"),
        nav("profile", "个人设置", "设置"),
      ];
    case "ai":
      return [nav("pad", "客房")];
    case "guest":
      return [nav("guest", "服务")];
    default:
      return [nav("home", "工作台")];
  }
}

export function defaultPage(role: string): string {
  return navForRole(role)[0]?.id ?? "home";
}
