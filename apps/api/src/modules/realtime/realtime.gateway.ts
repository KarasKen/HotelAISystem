import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Logger } from "@nestjs/common";
import type { Server, Socket } from "socket.io";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole } from "@hotel/domain";
import { AuthService } from "../auth/auth.service";

export interface RealtimeEvent {
  event_id: string;
  type: string;
  occurred_at: string;
  hotel_id?: string;
  branch_id?: string;
  created_by_admin_id?: string | null;
  task_id?: string;
  task_version?: number;
  conversation_id?: string;
  department_id?: string | null;
  /** 需要立刻收到这条事件的账号（含发送者自己的其他登录端） */
  account_ids?: string[];
  payload: Record<string, unknown>;
}

type AuthedSocket = Socket & { principal?: AuthPrincipal };

@WebSocketGateway({ cors: { origin: true, credentials: true }, namespace: "/realtime" })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(private readonly auth: AuthService) {}

  async handleConnection(client: AuthedSocket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ??
        (client.handshake.headers.authorization as string | undefined);
      const header = token?.startsWith("Bearer ") ? token : token ? `Bearer ${token}` : undefined;
      client.principal = await this.auth.resolveAccessToken(header);
      client.join(`account:${client.principal.account_id}`);
      this.logger.log(`realtime connected account=${client.principal.account_id}`);
      client.emit("event", {
        event_id: `realtime_connected_${client.principal.account_id}_${Date.now()}`,
        type: "realtime.connected",
        occurred_at: new Date().toISOString(),
        payload: {},
      });
    } catch {
      client.disconnect(true);
    }
  }

  @SubscribeMessage("subscribe")
  subscribe(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody()
    body: {
      hotel_id?: string;
      branch_id?: string;
      department_id?: string;
      conversation_id?: string;
      task_id?: string;
    },
  ) {
    const actor = client.principal;
    if (!actor) return { ok: false, error: "unauthenticated" };

    // Re-check scope on every subscribe
    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (body.hotel_id && body.hotel_id !== actor.hotel_id && actor.hotel_id) {
        // owner may cross branches under hotel_owner_id — allow hotel rooms by owner join
      }
      client.join(`owner:${actor.hotel_owner_id}`);
      if (body.branch_id) client.join(`branch:${body.branch_id}`);
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (body.branch_id && body.branch_id !== actor.branch_id) {
        return { ok: false, error: "branch_scope_denied" };
      }
      client.join(`branch:${actor.branch_id}`);
      client.join(`creator:${actor.account_id}`);
    } else if (actor.role === AccountRole.STAFF) {
      client.join(`branch:${actor.branch_id}`);
      client.join(`assignee:${actor.account_id}`);
      if (body.department_id) client.join(`department:${body.department_id}`);
      // Never grant AI conversation write rooms to staff
      if (body.conversation_id) {
        client.join(`conversation_ro:${body.conversation_id}`);
      }
    } else if (actor.role === AccountRole.GUEST) {
      if (body.conversation_id) client.join(`conversation:${body.conversation_id}`);
      if (body.task_id) client.join(`task:${body.task_id}`);
    } else {
      return { ok: false, error: "role_denied" };
    }

    return { ok: true, subscribed_at: new Date().toISOString() };
  }

  @SubscribeMessage("sync")
  sync(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { since?: string },
  ) {
    // Clients must re-fetch REST snapshots; do not trust local cache.
    return {
      ok: true,
      since: body.since ?? null,
      instruction: "refetch_rest_snapshot",
      server_time: new Date().toISOString(),
    };
  }

  publish(event: RealtimeEvent) {
    if (event.branch_id) this.server.to(`branch:${event.branch_id}`).emit("event", event);
    if (event.created_by_admin_id) {
      this.server.to(`creator:${event.created_by_admin_id}`).emit("event", event);
    }
    if (event.task_id) this.server.to(`task:${event.task_id}`).emit("event", event);
    if (event.conversation_id) {
      this.server.to(`conversation:${event.conversation_id}`).emit("event", event);
      this.server.to(`conversation_ro:${event.conversation_id}`).emit("event", event);
    }
    if (event.department_id) {
      this.server.to(`department:${event.department_id}`).emit("event", event);
    }
    // 同一账号多端登录：连接时已加入 account 房间，这里按成员推过去
    for (const accountId of event.account_ids ?? []) {
      if (accountId) this.server.to(`account:${accountId}`).emit("event", event);
    }
  }
}
