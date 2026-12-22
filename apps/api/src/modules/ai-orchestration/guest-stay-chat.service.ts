import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ConversationArchiveStatus,
  ConversationType,
  ErrorReasonCode,
  MessageAction,
  MessageSenderType,
} from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeGateway } from "../realtime/realtime.gateway";
import { TranslateService } from "../translate/translate.service";

export type StayContext = {
  /** 有绑房住次时为 stay id；仅「开放服务」无住次时为 null */
  stay_id: string | null;
  room_id: string | null;
  hotel_owner_id: string;
  hotel_id: string;
  branch_id: string;
  /** 对客落盘主键之一：开放期间按 AI 实例挂会话，刷新不丢 */
  ai_instance_id: string | null;
};

function guestAiPeerKey(ctx: StayContext): string {
  if (ctx.stay_id) return `guest_ai:stay:${ctx.stay_id}`;
  if (ctx.ai_instance_id) return `guest_ai:ai:${ctx.ai_instance_id}`;
  throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "guest AI chat context incomplete");
}

/**
 * Persist guest↔AI bubbles for the open service window so Pad refresh keeps history.
 * Checkout / 开房换客 recycles these conversations out of the guest chat surface.
 */
@Injectable()
export class GuestStayChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly translate: TranslateService,
  ) {}

  async resolveRoomId(actor: AuthPrincipal, roomId?: string | null): Promise<string | null> {
    if (roomId) return roomId;
    if (actor.role === AccountRole.GUEST) {
      const binding = await this.prisma.guestBinding.findFirst({
        where: {
          status: "active",
          unboundAt: null,
          guestAccountId: actor.account_id,
        },
        orderBy: { createdAt: "desc" },
        select: { roomId: true },
      });
      return binding?.roomId ?? null;
    }
    if (actor.role === AccountRole.AI) {
      const instance = await this.findAiInstanceForActor(actor);
      return instance?.roomId ?? null;
    }
    return null;
  }

  private async findAiInstanceForActor(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.AI) return null;
    const contact = await this.prisma.contact.findFirst({
      where: { accountId: actor.account_id, aiInstanceId: { not: null } },
      select: { aiInstanceId: true },
    });
    if (contact?.aiInstanceId) {
      return this.prisma.aIInstance.findUnique({
        where: { id: contact.aiInstanceId },
        select: {
          id: true,
          roomId: true,
          hotelId: true,
          branchId: true,
          hotelOwnerId: true,
          serviceOpen: true,
          displayName: true,
        },
      });
    }
    const account = await this.prisma.account.findUnique({
      where: { id: actor.account_id },
      select: { displayName: true, hotelId: true, branchId: true },
    });
    if (!account?.hotelId) return null;
    return this.prisma.aIInstance.findFirst({
      where: {
        hotelId: account.hotelId,
        branchId: account.branchId ?? undefined,
        displayName: account.displayName,
        status: "active",
      },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        roomId: true,
        hotelId: true,
        branchId: true,
        hotelOwnerId: true,
        serviceOpen: true,
        displayName: true,
      },
    });
  }

  async resolveActiveStay(
    actor: AuthPrincipal,
    roomId?: string | null,
  ): Promise<StayContext | null> {
    if (actor.role === AccountRole.GUEST) {
      const binding = await this.prisma.guestBinding.findFirst({
        where: {
          status: "active",
          unboundAt: null,
          guestAccountId: actor.account_id,
          writeEnabled: true,
        },
        orderBy: { createdAt: "desc" },
        include: { stay: true },
      });
      if (binding?.stay && binding.stay.status === "active") {
        return {
          stay_id: binding.stayId,
          room_id: binding.roomId ?? binding.stay.roomId,
          hotel_owner_id: binding.hotelOwnerId,
          hotel_id: binding.hotelId,
          branch_id: binding.branchId,
          ai_instance_id: null,
        };
      }
      return null;
    }

    if (actor.role === AccountRole.AI) {
      const instance = await this.findAiInstanceForActor(actor);
      if (!instance?.serviceOpen) return null;

      const resolvedRoomId = roomId ?? instance.roomId;
      if (resolvedRoomId) {
        const stay = await this.prisma.stay.findFirst({
          where: { roomId: resolvedRoomId, status: "active" },
          orderBy: { checkInAt: "desc" },
        });
        if (stay) {
          return {
            stay_id: stay.id,
            room_id: stay.roomId,
            hotel_owner_id: stay.hotelOwnerId,
            hotel_id: stay.hotelId,
            branch_id: stay.branchId,
            ai_instance_id: instance.id,
          };
        }
      }

      // 已开放但未绑房/无住次：仍按 AI 实例落盘，刷新不丢；退房时归档
      return {
        stay_id: null,
        room_id: instance.roomId,
        hotel_owner_id: instance.hotelOwnerId,
        hotel_id: instance.hotelId,
        branch_id: instance.branchId,
        ai_instance_id: instance.id,
      };
    }

    const resolvedRoomId = await this.resolveRoomId(actor, roomId);
    if (!resolvedRoomId) return null;

    const stay = await this.prisma.stay.findFirst({
      where: { roomId: resolvedRoomId, status: "active" },
      orderBy: { checkInAt: "desc" },
    });
    if (!stay) return null;

    return {
      stay_id: stay.id,
      room_id: stay.roomId,
      hotel_owner_id: stay.hotelOwnerId,
      hotel_id: stay.hotelId,
      branch_id: stay.branchId,
      ai_instance_id: null,
    };
  }

  async ensureGuestAiConversation(ctx: StayContext, aiAccountId: string) {
    const peerKey = guestAiPeerKey(ctx);
    const existing = await this.prisma.conversation.findFirst({
      where: {
        type: ConversationType.GUEST_AI,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        ...(ctx.stay_id
          ? { stayId: ctx.stay_id }
          : { peerKey, stayId: null }),
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      await this.ensureMember(existing.id, aiAccountId, true);
      if (!existing.peerKey) {
        await this.prisma.conversation.update({
          where: { id: existing.id },
          data: { peerKey },
        });
      }
      return existing;
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.conversation.create({
        data: {
          hotelOwnerId: ctx.hotel_owner_id,
          hotelId: ctx.hotel_id,
          branchId: ctx.branch_id,
          type: ConversationType.GUEST_AI,
          peerKey,
          stayId: ctx.stay_id,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
        },
      });
      await tx.conversationMember.create({
        data: {
          conversationId: created.id,
          accountId: aiAccountId,
          canSend: true,
          unreadCount: 0,
        },
      });
      return created;
    });
  }

  /** 只查不建：当前住次/开放期的对客 AI 会话 */
  async findActiveGuestAiConversation(ctx: StayContext) {
    const peerKey = guestAiPeerKey(ctx);
    return this.prisma.conversation.findFirst({
      where: {
        type: ConversationType.GUEST_AI,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        ...(ctx.stay_id ? { stayId: ctx.stay_id } : { peerKey, stayId: null }),
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /** 把「AI 转述员工回复」落成对客 AI 气泡：刷新/换端不丢，client_message_id 幂等 */
  async appendAiBubble(
    ctx: StayContext,
    aiAccountId: string,
    conversationId: string,
    input: { client_message_id: string; body: string },
  ) {
    const message = await this.createMessageIdempotent({
      conversationId,
      hotelOwnerId: ctx.hotel_owner_id,
      hotelId: ctx.hotel_id,
      branchId: ctx.branch_id,
      senderType: MessageSenderType.AI,
      senderAccountId: aiAccountId,
      clientMessageId: input.client_message_id,
      body: input.body,
    });
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: message.createdAt },
    });
    await this.publishChatUpdated(ctx, conversationId, message.id, [aiAccountId]);
    return message;
  }

  /** 客人刚开口就落盘并推给同一账号的其他登录端，不必等整段 AI 回复写完 */
  async persistGuestUtterance(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      room_id?: string | null;
      guest_text: string;
      client_message_id?: string;
    },
  ): Promise<{ conversation_id: string; stay_id: string | null; guest_message_id: string } | null> {
    const ctx = await this.resolveActiveStay(actor, input.room_id);
    if (!ctx) return null;

    const aiAccountId =
      actor.role === AccountRole.AI || actor.role === AccountRole.GUEST
        ? await this.resolveAiAccountId(actor, ctx)
        : actor.account_id;
    if (!aiAccountId) return null;

    const conversation = await this.ensureGuestAiConversation(ctx, aiAccountId);
    const baseId = input.client_message_id?.trim() || randomUUID();
    const guestMessage = await this.createMessageIdempotent({
      conversationId: conversation.id,
      hotelOwnerId: ctx.hotel_owner_id,
      hotelId: ctx.hotel_id,
      branchId: ctx.branch_id,
      senderType: MessageSenderType.GUEST,
      senderAccountId: actor.role === AccountRole.GUEST ? actor.account_id : null,
      clientMessageId: `${baseId}:guest`,
      body: input.guest_text,
    });
    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: guestMessage.createdAt },
    });
    await this.publishChatUpdated(ctx, conversation.id, guestMessage.id, [
      aiAccountId,
      actor.account_id,
    ]);
    return {
      conversation_id: conversation.id,
      stay_id: ctx.stay_id,
      guest_message_id: guestMessage.id,
    };
  }

  async persistTurn(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      room_id?: string | null;
      guest_text: string;
      ai_reply: string;
      client_message_id?: string;
    },
  ): Promise<{
    conversation_id: string;
    stay_id: string | null;
    guest_message_id: string;
    ai_message_id: string;
  } | null> {
    const ctx = await this.resolveActiveStay(actor, input.room_id);
    if (!ctx) return null;

    const aiAccountId =
      actor.role === AccountRole.AI || actor.role === AccountRole.GUEST
        ? await this.resolveAiAccountId(actor, ctx)
        : actor.account_id;
    if (!aiAccountId) return null;

    const conversation = await this.ensureGuestAiConversation(ctx, aiAccountId);
    const baseId = input.client_message_id?.trim() || randomUUID();
    const guestClientId = `${baseId}:guest`;
    const aiClientId = `${baseId}:ai`;

    const guestMessage = await this.createMessageIdempotent({
      conversationId: conversation.id,
      hotelOwnerId: ctx.hotel_owner_id,
      hotelId: ctx.hotel_id,
      branchId: ctx.branch_id,
      senderType: MessageSenderType.GUEST,
      senderAccountId: actor.role === AccountRole.GUEST ? actor.account_id : null,
      clientMessageId: guestClientId,
      body: input.guest_text,
    });
    const aiMessage = await this.createMessageIdempotent({
      conversationId: conversation.id,
      hotelOwnerId: ctx.hotel_owner_id,
      hotelId: ctx.hotel_id,
      branchId: ctx.branch_id,
      senderType: MessageSenderType.AI,
      senderAccountId: aiAccountId,
      clientMessageId: aiClientId,
      body: input.ai_reply,
    });

    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: aiMessage.createdAt },
    });

    await this.publishChatUpdated(ctx, conversation.id, aiMessage.id, [
      aiAccountId,
      actor.account_id,
    ]);

    return {
      conversation_id: conversation.id,
      stay_id: ctx.stay_id,
      guest_message_id: guestMessage.id,
      ai_message_id: aiMessage.id,
    };
  }

  private async publishChatUpdated(
    ctx: StayContext,
    conversationId: string,
    messageId: string,
    extraAccountIds: Array<string | null | undefined>,
  ) {
    const members = await this.prisma.conversationMember.findMany({
      where: { conversationId },
      select: { accountId: true },
    });
    const accountIds = [
      ...new Set(
        [...members.map((row) => row.accountId), ...extraAccountIds].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ];
    this.realtime.publish({
      event_id: `guest_msg_${messageId}`,
      type: "chat.message.created",
      occurred_at: new Date().toISOString(),
      hotel_id: ctx.hotel_id,
      branch_id: ctx.branch_id,
      conversation_id: conversationId,
      account_ids: accountIds,
      payload: {
        conversation_id: conversationId,
        message_id: messageId,
        branch_id: ctx.branch_id,
      },
    });
  }

  async listActiveHistory(
    actor: AuthPrincipal,
    query: { room_id?: string | null; stay_id?: string | null; limit?: number },
  ) {
    const ctx = query.stay_id
      ? await this.stayContextById(query.stay_id)
      : await this.resolveActiveStay(actor, query.room_id);

    if (!ctx) {
      return { stay_id: null as string | null, conversation_id: null as string | null, items: [] as Array<{
        id: string;
        role: "guest" | "ai";
        body: string;
        created_at: string;
      }> };
    }

    this.assertCanReadStay(actor, ctx);

    const peerKey = guestAiPeerKey(ctx);
    const conversation = await this.prisma.conversation.findFirst({
      where: {
        type: ConversationType.GUEST_AI,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        ...(ctx.stay_id
          ? { stayId: ctx.stay_id }
          : { peerKey, stayId: null }),
      },
      orderBy: { createdAt: "desc" },
    });
    if (!conversation) {
      return { stay_id: ctx.stay_id, conversation_id: null, items: [] };
    }

    const rows = await this.prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "asc" },
      take: Math.min(query.limit ?? 200, 500),
    });

    // 员工回复经 AI 转述后存在这里；客人换了界面语言，历史也跟着换
    const bodies = await this.translate.many(
      rows.map((row) => row.body),
      this.translate.usageFor(actor),
    );
    return {
      stay_id: ctx.stay_id,
      conversation_id: conversation.id,
      items: rows.map((row, i) => ({
        id: row.id,
        role: (row.senderType === MessageSenderType.GUEST ? "guest" : "ai") as "guest" | "ai",
        body: bodies[i] ?? row.body,
        created_at: row.createdAt.toISOString(),
      })),
    };
  }

  private async stayContextById(stayId: string): Promise<StayContext | null> {
    const stay = await this.prisma.stay.findUnique({ where: { id: stayId } });
    if (!stay || stay.status !== "active") return null;
    return {
      stay_id: stay.id,
      room_id: stay.roomId,
      hotel_owner_id: stay.hotelOwnerId,
      hotel_id: stay.hotelId,
      branch_id: stay.branchId,
      ai_instance_id: null,
    };
  }

  private assertCanReadStay(actor: AuthPrincipal, ctx: StayContext) {
    if (
      actor.role === AccountRole.SYSTEM_ADMIN ||
      actor.role === AccountRole.OPS_ADMIN ||
      actor.role === AccountRole.SUB_OPS_ADMIN
    ) {
      return;
    }
    if (actor.role === AccountRole.HOTEL_OWNER && actor.hotel_owner_id === ctx.hotel_owner_id) {
      return;
    }
    if (actor.hotel_id === ctx.hotel_id && actor.branch_id === ctx.branch_id) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot read stay chat");
  }

  async resolveAiAccountId(actor: AuthPrincipal, ctx: StayContext): Promise<string | null> {
    if (actor.role === AccountRole.AI) return actor.account_id;
    const instance = ctx.ai_instance_id
      ? await this.prisma.aIInstance.findUnique({ where: { id: ctx.ai_instance_id } })
      : ctx.room_id
        ? await this.prisma.aIInstance.findFirst({
            where: {
              hotelId: ctx.hotel_id,
              branchId: ctx.branch_id,
              roomId: ctx.room_id,
              status: "active",
            },
            orderBy: { updatedAt: "desc" },
          })
        : null;
    if (!instance) return null;
    const contact = await this.prisma.contact.findFirst({
      where: { aiInstanceId: instance.id, accountId: { not: null } },
      select: { accountId: true },
    });
    if (contact?.accountId) return contact.accountId;
    const account = await this.prisma.account.findFirst({
      where: {
        hotelId: ctx.hotel_id,
        branchId: ctx.branch_id,
        role: AccountRole.AI,
        displayName: instance.displayName,
        status: "active",
      },
      select: { id: true },
    });
    return account?.id ?? null;
  }

  private async ensureMember(conversationId: string, accountId: string, canSend: boolean) {
    await this.prisma.conversationMember.upsert({
      where: { conversationId_accountId: { conversationId, accountId } },
      create: { conversationId, accountId, canSend, unreadCount: 0 },
      update: {},
    });
  }

  private async createMessageIdempotent(input: {
    conversationId: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string;
    senderType: string;
    senderAccountId: string | null;
    clientMessageId: string;
    body: string;
  }) {
    if (input.senderAccountId) {
      const existing = await this.prisma.message.findUnique({
        where: {
          senderAccountId_clientMessageId: {
            senderAccountId: input.senderAccountId,
            clientMessageId: input.clientMessageId,
          },
        },
      });
      if (existing) return existing;
    } else {
      // 客房气泡 sender 可为空，库唯一键挡不住重复，按会话+客户端 id 幂等
      const existing = await this.prisma.message.findFirst({
        where: {
          conversationId: input.conversationId,
          clientMessageId: input.clientMessageId,
        },
      });
      if (existing) return existing;
    }

    try {
      return await this.prisma.message.create({
        data: {
          conversationId: input.conversationId,
          hotelOwnerId: input.hotelOwnerId,
          hotelId: input.hotelId,
          branchId: input.branchId,
          senderType: input.senderType,
          senderAccountId: input.senderAccountId,
          clientMessageId: input.clientMessageId,
          action: MessageAction.TEXT,
          body: input.body,
        },
      });
    } catch {
      if (!input.senderAccountId) {
        const again = await this.prisma.message.findFirst({
          where: {
            conversationId: input.conversationId,
            clientMessageId: input.clientMessageId,
          },
        });
        if (again) return again;
        throw new PersistenceError(ErrorReasonCode.CONFLICT, "Message create failed");
      }
      const again = await this.prisma.message.findUnique({
        where: {
          senderAccountId_clientMessageId: {
            senderAccountId: input.senderAccountId,
            clientMessageId: input.clientMessageId,
          },
        },
      });
      if (again) return again;
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Message create failed");
    }
  }
}
