export type NavItem = { id: string; label: string };

export const ROLE_LABEL: Record<string, string> = {
  system_admin: "系统管理员",
  ops_admin: "运营管理员",
  sub_ops_admin: "子运营管理员",
  hotel_owner: "酒店老板",
  branch_admin: "酒店经理",
  staff: "服务员",
  front_desk: "前台",
  ai: "AI",
  guest: "旅客",
};

export const AI_KIND_LABEL: Record<string, string> = {
  room: "客房 AI",
  front_desk: "前台 AI",
  broadcast: "播报 AI",
};

export function navForRole(role: string): NavItem[] {
  switch (role) {
    case "system_admin":
    case "ops_admin":
      return [
        { id: "home", label: "工作台" },
        { id: "org", label: "组织" },
        { id: "llm", label: "模型" },
        { id: "profile", label: "设置" },
        { id: "audit", label: "审计" },
      ];
    case "sub_ops_admin":
      return [
        { id: "home", label: "工作台" },
        { id: "org", label: "组织" },
        { id: "profile", label: "设置" },
        { id: "audit", label: "审计" },
      ];
    case "hotel_owner":
      return [
        { id: "workbench", label: "工作台" },
        { id: "org", label: "组织" },
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "finance", label: "财务" },
        { id: "profile", label: "设置" },
      ];
    case "branch_admin":
      return [
        { id: "workbench", label: "工作台" },
        { id: "org", label: "账号" },
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "profile", label: "设置" },
      ];
    case "staff":
      return [
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "profile", label: "设置" },
      ];
    case "ai":
      return [{ id: "pad", label: "客房" }];
    case "guest":
      return [{ id: "guest", label: "服务" }];
    default:
      return [{ id: "home", label: "工作台" }];
  }
}

export function defaultPage(role: string): string {
  return navForRole(role)[0]?.id ?? "home";
}
