import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ConversationType, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { AccessAuditService } from "../../access-control/access-audit.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { RealtimeGateway } from "../../realtime/realtime.gateway";

@Injectable()
export class ChatMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly accessAudit: AccessAuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async send(
    actor: AuthPrincipal,
    input: {
      conversation_id: string;
      client_message_id: string;
      body: string;
      action?: string;
      receiver_account_id?: string;
    },
  ) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: input.conversation_id },
      include: { members: true },
    });
    if (!conv) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Conversation not found");

    const me = conv.members.find((m) => m.accountId === actor.account_id);
    if (!me && actor.role !== AccountRole.HOTEL_OWNER && actor.role !== AccountRole.AI) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Not a member");
    }
    if (conv.type.startsWith("group_") && actor.role === AccountRole.AI) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "群聊只用于人员沟通");
    }

    const targetIsAi =
      conv.type === ConversationType.AI_STAFF ||
      conv.type === ConversationType.GUEST_AI ||
      Boolean(input.receiver_account_id === null && conv.type.includes("ai"));

    const decision = this.policies.canSendMessage(actor, {
      conversation_id: conv.id,
      hotel_owner_id: conv.hotelOwnerId,
      hotel_id: conv.hotelId,
      branch_id: conv.branchId,
      conversation_type: conv.type as import("@hotel/domain").ConversationType,
      created_by_admin_id: conv.createdByAdminId,
      member_can_send:
        me?.canSend ?? (actor.role === AccountRole.HOTEL_OWNER || actor.role === AccountRole.AI),
      target_is_ai: targetIsAi,
    });

    if (!decision.allowed) {
      await this.accessAudit.recordDenial({
        actor,
        action: "chat.message.send",
        reason: decision.reason ?? "denied",
        targetType: "conversation",
        targetId: conv.id,
      });
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason ?? "send denied");
    }

    // Explicit staff/前台 → AI rejection at every entry
    if (
      (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) &&
      targetIsAi
    ) {
      await this.accessAudit.recordDenial({
        actor,
        action: "chat.message.send",
        reason: "staff_to_ai_blocked",
        targetType: "conversation",
        targetId: conv.id,
      });
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "staff cannot send to AI");
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const message = await tx.message.create({
          data: {
            conversationId: conv.id,
            hotelOwnerId: conv.hotelOwnerId,
            hotelId: conv.hotelId,
            branchId: conv.branchId,
            senderType: actor.role,
            senderAccountId: actor.account_id,
            receiverAccountId: input.receiver_account_id ?? null,
            clientMessageId: input.client_message_id,
            action: input.action ?? "text",
            body: input.body.slice(0, 4000),
          },
        });
        await tx.conversation.update({
          where: { id: conv.id },
          data: { lastMessageAt: message.createdAt },
        });
        await tx.conversationMember.updateMany({
          where: {
            conversationId: conv.id,
            accountId: { not: actor.account_id },
          },
          data: { unreadCount: { increment: 1 } },
        });
        return message;
      });

      this.realtime.publish({
        event_id: `msg_${created.id}`,
        type: "chat.message.created",
        occurred_at: created.createdAt.toISOString(),
        hotel_id: conv.hotelId,
        branch_id: conv.branchId,
        created_by_admin_id: conv.createdByAdminId,
        conversation_id: conv.id,
        payload: {
          conversation_id: conv.id,
          message_id: created.id,
          branch_id: conv.branchId,
        },
      });

      return {
        message_id: created.id,
        conversation_id: conv.id,
        client_message_id: created.clientMessageId,
        created_at: created.createdAt.toISOString(),
      };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "P2002") {
        const existing = await this.prisma.message.findFirst({
          where: {
            senderAccountId: actor.account_id,
            clientMessageId: input.client_message_id,
          },
        });
        if (existing) {
          return {
            message_id: existing.id,
            conversation_id: existing.conversationId,
            client_message_id: existing.clientMessageId,
            created_at: existing.createdAt.toISOString(),
            idempotent: true,
          };
        }
      }
      throw err;
    }
  }
}
