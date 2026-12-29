import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { useHotelClient } from "./client";
import type { Session } from "./session";

export type ChatRealtimeEvent = {
  event_id: string;
  type: string;
  conversation_id?: string;
  payload?: { conversation_id?: string; message_id?: string };
};

/**
 * 登录后接入 /realtime。同一账号多个登录端都在 account 房间里，
 * 对端发消息会立刻收到 chat.message.created。
 */
export function useAccountRealtime(
  session: Session,
  onEvent: (event: ChatRealtimeEvent) => void,
) {
  const { voiceSocketOrigin } = useHotelClient();
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    const origin = voiceSocketOrigin().replace(/\/$/, "");
    if (!origin || !session.accessToken) return;
    const socket: Socket = io(`${origin}/realtime`, {
      path: "/socket.io",
      auth: { token: session.accessToken },
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
    });
    const onIncoming = (raw: unknown) => {
      const ev = raw as ChatRealtimeEvent;
      if (!ev?.type) return;
      handlerRef.current(ev);
    };
    socket.on("event", onIncoming);
    socket.on("sync", onIncoming);
    return () => {
      socket.off("event", onIncoming);
      socket.off("sync", onIncoming);
      socket.disconnect();
    };
  }, [session.accessToken, session.accountId, voiceSocketOrigin]);
}
