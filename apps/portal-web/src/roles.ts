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

export function aiRoleLabel(aiKind?: string | null): string {
  if (aiKind && AI_KIND_LABEL[aiKind]) return AI_KIND_LABEL[aiKind];
  return "AI";
}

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
    case "front_desk":
      return [
        { id: "workbench", label: "工作台" },
        { id: "tasks", label: "任务" },
        { id: "chat", label: "聊天" },
        { id: "profile", label: "个人设置" },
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
