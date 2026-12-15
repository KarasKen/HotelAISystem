export type NavItem = { id: string; label: string };

export const ROLE_LABEL: Record<string, string> = {
  system_admin: "系统管理员",
  ops_admin: "运营管理员",
  sub_ops_admin: "子运营管理员",
  hotel_owner: "酒店老板",
  branch_admin: "酒店经理",
  staff: "服务员",
  ai: "客房 AI",
  guest: "旅客",
};

export function navForRole(role: string): NavItem[] {
  switch (role) {
    case "system_admin":
    case "ops_admin":
      return [
        { id: "home", label: "工作台" },
        { id: "org", label: "组织与账号" },
        { id: "llm", label: "大模型" },
        { id: "profile", label: "个人设置" },
        { id: "audit", label: "审计" },
      ];
    case "sub_ops_admin":
      return [
        { id: "home", label: "工作台" },
        { id: "org", label: "组织与账号" },
        { id: "profile", label: "个人设置" },
        { id: "audit", label: "审计" },
      ];
    case "hotel_owner":
      return [
        { id: "workbench", label: "工作台" },
        { id: "org", label: "组织与账号" },
        { id: "rooms", label: "房间与设备" },
        { id: "config", label: "服务配置" },
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "finance", label: "积分与余额" },
        { id: "profile", label: "个人设置" },
      ];
    case "branch_admin":
      return [
        { id: "workbench", label: "工作台" },
        { id: "org", label: "本店账号" },
        { id: "rooms", label: "房间与设备" },
        { id: "config", label: "服务配置" },
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "profile", label: "个人设置" },
      ];
    case "staff":
      return [
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "profile", label: "个人设置" },
      ];
    case "ai":
      return [
        { id: "pad", label: "客房服务" },
        { id: "tasks", label: "任务进度" },
        { id: "profile", label: "个人设置" },
      ];
    case "guest":
      return [
        { id: "guest", label: "远程服务" },
        { id: "tasks", label: "服务进度" },
      ];
    default:
      return [{ id: "home", label: "工作台" }];
  }
}

export function defaultPage(role: string): string {
  return navForRole(role)[0]?.id ?? "home";
}
