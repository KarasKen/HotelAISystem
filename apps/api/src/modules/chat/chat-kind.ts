/** 真人会话：一对一工作聊与人员群。AI 会话仍走原来的自动翻译。 */
export function isHumanChatType(type: string): boolean {
  return type === "staff_staff" || type.startsWith("group_");
}

export function isAiChatType(type: string): boolean {
  return type === "ai_staff" || type === "guest_ai";
}
