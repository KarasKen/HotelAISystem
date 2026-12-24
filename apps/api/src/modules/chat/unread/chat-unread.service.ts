import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { PrismaService } from "../../../prisma/prisma.service";
import { RealtimeGateway } from "../../realtime/realtime.gateway";
import { groupHistorySince, messageVisibleSince } from "../history-visibility";

@Injectable()
export class ChatUnreadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async markRead(
    actor: AuthPrincipal,
    conversationId: string,
    input: { last_read_message_id: string },
  ) {
    const member = await this.prisma.conversationMember.findUnique({
      where: {
        conversationId_accountId: {
          conversationId,
          accountId: actor.account_id,
        },
      },
      include: { conversation: { select: { type: true } } },
    });
    if (!member) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Not a conversation member");
    }

    const msg = await this.prisma.message.findFirst({
      where: { id: input.last_read_message_id, conversationId },
    });
    if (!msg) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Message not found in conversation");
    }
    const since = groupHistorySince({
      conversationType: member.conversation.type,
      joinedAt: member.joinedAt,
    });
    if (!messageVisibleSince(msg.createdAt, since)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Message not found in conversation");
    }

    const updated = await this.prisma.conversationMember.update({
      where: { conversationId_accountId: { conversationId, accountId: actor.account_id } },
      data: {
        lastReadMessageId: input.last_read_message_id,
        unreadCount: 0,
      },
    });

    this.realtime.publish({
      event_id: `read_${conversationId}_${input.last_read_message_id}`,
      type: "chat.unread.updated",
      occurred_at: new Date().toISOString(),
      conversation_id: conversationId,
      payload: { conversation_id: conversationId, unread_count: 0, account_id: actor.account_id },
    });

    return {
      conversation_id: conversationId,
      last_read_message_id: updated.lastReadMessageId,
      unread_count: updated.unreadCount,
    };
  }
}
