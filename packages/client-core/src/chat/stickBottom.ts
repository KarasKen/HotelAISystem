import { useRef } from "react";

/** 距底部小于这个像素，视为正在看最新消息 */
export const CHAT_NEAR_BOTTOM_PX = 80;

export function chatNearBottom(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  slack = CHAT_NEAR_BOTTOM_PX,
): boolean {
  return scrollHeight - scrollTop - clientHeight <= slack;
}

/**
 * 内容突然变高时，如果刚才已经贴底，继续视为贴底。
 * 否则新消息把 scrollHeight 撑高后，会被误判成用户离开了底部。
 */
export function nextChatStick(opts: {
  sticking: boolean;
  prevHeight: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): { sticking: boolean; height: number } {
  const nearBottom = chatNearBottom(opts.scrollTop, opts.scrollHeight, opts.clientHeight);
  // 手动滚回底部：无论刚才有没有离开，都重新贴底
  if (nearBottom) {
    return { sticking: true, height: opts.scrollHeight };
  }
  const grew = opts.scrollHeight > opts.prevHeight + 1;
  // 初次还没记下高度，或内容刚被新消息撑高：只要刚才在看最新消息，就继续贴底
  if (opts.sticking && (opts.prevHeight <= 0 || grew)) {
    return { sticking: true, height: opts.scrollHeight };
  }
  return { sticking: false, height: opts.scrollHeight };
}

/** 聊天列表是否跟随最新消息：只记状态，真正滚动由各端 UI 执行 */
export function useChatStickState() {
  const stickRef = useRef(true);
  const heightRef = useRef(0);

  function resetStick() {
    stickRef.current = true;
    heightRef.current = 0;
  }

  function forceStick() {
    stickRef.current = true;
  }

  function noteHeight(scrollHeight: number) {
    if (scrollHeight > 0) heightRef.current = scrollHeight;
  }

  function onScrollMetrics(scrollTop: number, scrollHeight: number, clientHeight: number) {
    const next = nextChatStick({
      sticking: stickRef.current,
      prevHeight: heightRef.current,
      scrollTop,
      scrollHeight,
      clientHeight,
    });
    stickRef.current = next.sticking;
    heightRef.current = next.height;
    return next.sticking;
  }

  return { stickRef, resetStick, forceStick, noteHeight, onScrollMetrics };
}
