import type { ScrollView } from "react-native";
import { chatNearBottom } from "@hotel/client-core";

type ScrollNode = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
};

/** Expo Web 上 ScrollView 能拿到真实滚动节点；原生端没有这块 DOM。 */
export function chatScrollNode(list: ScrollView | null): ScrollNode | null {
  const node = (list as unknown as { getScrollableNode?: () => unknown } | null)?.getScrollableNode?.();
  if (!node || typeof node !== "object") return null;
  const el = node as Partial<ScrollNode>;
  if (typeof el.scrollTop !== "number" || typeof el.scrollHeight !== "number" || typeof el.clientHeight !== "number") {
    return null;
  }
  return el as ScrollNode;
}

export function readChatScrollMetrics(
  list: ScrollView | null,
  fallback: { scrollTop: number; scrollHeight: number; clientHeight: number },
) {
  const node = chatScrollNode(list);
  if (!node) return fallback;
  return {
    scrollTop: node.scrollTop,
    scrollHeight: node.scrollHeight,
    clientHeight: node.clientHeight,
  };
}

/** 跟 PC 页一样直接把滚动条拉到底，避免 RN scrollToEnd 在网页上偶发不到位。 */
export function pinChatScrollView(list: ScrollView | null, animated: boolean): number {
  const node = chatScrollNode(list);
  if (node) {
    node.scrollTop = node.scrollHeight;
    return node.scrollHeight;
  }
  list?.scrollToEnd({ animated });
  return 0;
}

export function chatListNearBottom(list: ScrollView | null): boolean {
  const node = chatScrollNode(list);
  if (!node) return false;
  return chatNearBottom(node.scrollTop, node.scrollHeight, node.clientHeight);
}
