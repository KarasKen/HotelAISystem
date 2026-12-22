import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ConversationType,
  ErrorReasonCode,
  MessageAction,
  MessageSenderType,
  TaskChannel,
} from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { LlmService } from "../llm/llm.service";
import type { LlmUsageContext } from "../llm/llm-usage";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class ConversationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly llm: LlmService,
  ) {}

  async createConversation(actor: AuthPrincipal, input: {
    hotel_owner_id: string;
    hotel_id: string;
    branch_id: string;
    type: string;
    stay_id?: string | null;
    member_account_ids: string[];
    channel?: string;
  }) {
    const type = input.type as (typeof ConversationType)[keyof typeof ConversationType];
    if (!Object.values(ConversationType).includes(type)) {
      throw new PersistenceError(ErrorReasonCode.INVALID_CONVERSATION_TYPE, "Illegal conversation type");
    }
    this.assertBranchScope(actor, input.hotel_id, input.branch_id);

    // Staff must not create writable guest_ai / ai_staff sessions
    if (
      actor.role === AccountRole.STAFF &&
      (type === ConversationType.GUEST_AI || type === ConversationType.AI_STAFF)
    ) {
      throw new PersistenceError(
        ErrorReasonCode.FORBIDDEN,
        "Staff cannot create writable AI business conversations",
      );
    }

    const conversation = await this.prisma.$transaction(async (tx) => {
      const row = await tx.conversation.create({
        data: {
          hotelOwnerId: input.hotel_owner_id,
          hotelId: input.hotel_id,
          branchId: input.branch_id,
          type,
          createdByAdminId:
            actor.role === AccountRole.BRANCH_ADMIN ? actor.account_id : null,
          stayId: input.stay_id ?? null,
        },
      });

      const memberIds = Array.from(new Set([actor.account_id, ...input.member_account_ids]));
      for (const accountId of memberIds) {
        const canSend = this.memberCanSend(actor, type, accountId === actor.account_id);
        await tx.conversationMember.create({
          data: {
            conversationId: row.id,
            accountId,
            canSend,
            unreadCount: 0,
          },
        });
      }
      return row;
    });

    return this.getConversation(actor, conversation.id);
  }

  async getConversation(actor: AuthPrincipal, id: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id },
      include: { members: true },
    });
    if (!conversation) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Conversation not found");
    }
    this.assertCanAccessConversation(actor, conversation);

    const me = conversation.members.find((m) => m.accountId === actor.account_id);
    return {
      id: conversation.id,
      hotel_owner_id: conversation.hotelOwnerId,
      hotel_id: conversation.hotelId,
      branch_id: conversation.branchId,
      type: conversation.type,
      created_by_admin_id: conversation.createdByAdminId,
      stay_id: conversation.stayId,
      last_message_at: conversation.lastMessageAt?.toISOString() ?? null,
      can_send: me?.canSend ?? false,
      member_can_send: me?.canSend ?? false,
      unread_count: me?.unreadCount ?? 0,
      members: conversation.members.map((m) => ({
        account_id: m.accountId,
        unread_count: m.unreadCount,
        can_send: m.canSend,
        last_read_message_id: m.lastReadMessageId,
      })),
    };
  }

  async sendMessage(actor: AuthPrincipal, input: {
    conversation_id: string;
    client_message_id: string;
    body: string;
    action?: string;
    channel?: string;
    invoke_llm?: boolean;
  }) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: input.conversation_id },
      include: { members: true },
    });
    if (!conversation) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Conversation not found");
    }
    this.assertCanAccessConversation(actor, conversation);

    const me = conversation.members.find((m) => m.accountId === actor.account_id);
    const decision = this.policies.canSendMessage(actor, {
      conversation_id: conversation.id,
      conversation_type: conversation.type as (typeof ConversationType)[keyof typeof ConversationType],
      hotel_owner_id: conversation.hotelOwnerId,
      hotel_id: conversation.hotelId,
      branch_id: conversation.branchId,
      created_by_admin_id: conversation.createdByAdminId,
      member_can_send: me?.canSend ?? false,
      target_is_ai:
        conversation.type === ConversationType.GUEST_AI ||
        conversation.type === ConversationType.AI_STAFF,
    });
    if (!decision.allowed) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
    }

    // Staff → AI business messages must be rejected server-side
    if (
      actor.role === AccountRole.STAFF &&
      (conversation.type === ConversationType.GUEST_AI ||
        conversation.type === ConversationType.AI_STAFF)
    ) {
      throw new PersistenceError(
        ErrorReasonCode.FORBIDDEN,
        "Staff AI sessions are read-only",
      );
    }

    const action = input.action ?? MessageAction.TEXT;
    const senderType =
      actor.role === AccountRole.AI
        ? MessageSenderType.AI
        : actor.role === AccountRole.GUEST
          ? MessageSenderType.GUEST
          : actor.role === AccountRole.STAFF
            ? MessageSenderType.STAFF
            : MessageSenderType.ACCOUNT;

    try {
      const message = await this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          hotelOwnerId: conversation.hotelOwnerId,
          hotelId: conversation.hotelId,
          branchId: conversation.branchId,
          senderType,
          senderAccountId: actor.account_id,
          receiverAccountId: null,
          clientMessageId: input.client_message_id,
          action,
          body: input.body,
        },
      });

      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: message.createdAt },
      });

      await this.prisma.conversationMember.updateMany({
        where: {
          conversationId: conversation.id,
          accountId: { not: actor.account_id },
        },
        data: { unreadCount: { increment: 1 } },
      });

      let llm_intent = null as Awaited<ReturnType<LlmService["completeIntent"]>> | null;
      if (
        input.invoke_llm !== false &&
        conversation.type === ConversationType.GUEST_AI &&
        actor.role === AccountRole.GUEST
      ) {
        try {
          llm_intent = await this.llm.completeIntent(
            [{ role: "user", content: input.body }],
            { usage: await this.guestChatUsage(conversation) },
          );
        } catch {
          // Recoverable — message already persisted; do not create half tasks.
          llm_intent = null;
        }
      }

      return {
        message: this.messageDto(message),
        llm_intent,
        channel: input.channel ?? TaskChannel.WEB,
      };
    } catch (error) {
      if (
        typeof error === "object" &&
        error &&
        "code" in error &&
        (error as { code: string }).code === "P2002"
      ) {
        const existing = await this.prisma.message.findFirst({
          where: {
            senderAccountId: actor.account_id,
            clientMessageId: input.client_message_id,
          },
        });
        if (existing) return { message: this.messageDto(existing), llm_intent: null };
      }
      throw error;
    }
  }

  async listMessages(actor: AuthPrincipal, conversationId: string, cursor?: string, limit = 50) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Conversation not found");
    }
    this.assertCanAccessConversation(actor, conversation);

    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 100),
    });

    return {
      items: rows.map((m) => this.messageDto(m)),
      next_cursor: rows.length ? rows[rows.length - 1]?.createdAt.toISOString() ?? null : null,
    };
  }

  private memberCanSend(
    actor: AuthPrincipal,
    type: string,
    isSelf: boolean,
  ): boolean {
    if (!isSelf) {
      // Other members: staff in AI sessions are read-only
      if (
        actor.role === AccountRole.STAFF &&
        (type === ConversationType.GUEST_AI || type === ConversationType.AI_STAFF)
      ) {
        return false;
      }
      return type === ConversationType.STAFF_STAFF;
    }
    if (
      actor.role === AccountRole.STAFF &&
      (type === ConversationType.GUEST_AI || type === ConversationType.AI_STAFF)
    ) {
      return false;
    }
    return true;
  }

  private assertBranchScope(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER) return;
    if (actor.hotel_id === hotelId && actor.branch_id === branchId) return;
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Branch scope denied");
  }

  private assertCanAccessConversation(
    actor: AuthPrincipal,
    conversation: {
      hotelOwnerId: string;
      hotelId: string;
      branchId: string;
      createdByAdminId: string | null;
      type: string;
    },
  ) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id === conversation.hotelOwnerId) return;
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (
        actor.branch_id === conversation.branchId &&
        (conversation.createdByAdminId === null ||
          conversation.createdByAdminId === actor.account_id)
      ) {
        return;
      }
    }
    if (actor.branch_id === conversation.branchId) return;
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Conversation scope denied");
  }

  private async guestChatUsage(conversation: {
    hotelOwnerId: string;
    hotelId: string;
    branchId: string;
    peerKey: string | null;
  }): Promise<LlmUsageContext> {
    const aiInstanceId = conversation.peerKey?.startsWith("ai:")
      ? conversation.peerKey.split(":")[1] ?? null
      : null;
    const ai = aiInstanceId
      ? await this.prisma.aIInstance.findUnique({
          where: { id: aiInstanceId },
          select: { id: true, kind: true, displayName: true },
        })
      : null;
    return {
      hotelOwnerId: conversation.hotelOwnerId,
      hotelId: conversation.hotelId,
      branchId: conversation.branchId,
      aiInstanceId: ai?.id ?? aiInstanceId,
      aiKind: ai?.kind ?? null,
      aiDisplayName: ai?.displayName ?? null,
      purpose: "guest_chat",
    };
  }

  private messageDto(message: {
    id: string;
    conversationId: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string;
    senderType: string;
    senderAccountId: string | null;
    receiverAccountId: string | null;
    clientMessageId: string;
    action: string;
    body: string;
    createdAt: Date;
  }) {
    return {
      id: message.id,
      conversation_id: message.conversationId,
      hotel_owner_id: message.hotelOwnerId,
      hotel_id: message.hotelId,
      branch_id: message.branchId,
      sender_type: message.senderType,
      sender_account_id: message.senderAccountId,
      receiver_account_id: message.receiverAccountId,
      client_message_id: message.clientMessageId,
      action: message.action,
      body: message.body,
      created_at: message.createdAt.toISOString(),
    };
  }
}
