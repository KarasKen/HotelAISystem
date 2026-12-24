/**
 * 群聊历史可见性：成员只能看到自己加入时刻及之后的消息。
 * 老板等非成员的全局查看不受这条限制。
 */

export function isGroupChatType(type: string): boolean {
  return type.startsWith("group_");
}

export function groupHistorySince(input: {
  conversationType: string;
  joinedAt?: Date | null;
}): Date | null {
  if (!input.joinedAt || !isGroupChatType(input.conversationType)) return null;
  return input.joinedAt;
}

export function messageVisibleSince(createdAt: Date, since: Date | null): boolean {
  if (!since) return true;
  return createdAt.getTime() >= since.getTime();
}

export function visibleLastMessage<T extends { createdAt: Date }>(
  last: T | undefined,
  since: Date | null,
): T | undefined {
  if (!last) return undefined;
  return messageVisibleSince(last.createdAt, since) ? last : undefined;
}
