import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ConversationArchiveStatus,
  ErrorReasonCode,
} from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { TranslateService } from "../../translate/translate.service";
import { isAiChatType } from "../chat-kind";
import { groupHistorySince, visibleLastMessage } from "../history-visibility";

@Injectable()
export class ChatConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly translate: TranslateService,
  ) {}

  async list(actor: AuthPrincipal, query: { hotel_id?: string; branch_id?: string }) {
    const where: Record<string, unknown> = {
      archiveStatus: ConversationArchiveStatus.ACTIVE,
      members: { some: { accountId: actor.account_id } },
    };
    if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id;
      delete (where as { members?: unknown }).members;
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      where.branchId = actor.branch_id;
      where.OR = [
        { createdByAdminId: actor.account_id },
        { members: { some: { accountId: actor.account_id } } },
      ];
      delete (where as { members?: unknown }).members;
    }

    const rows = await this.prisma.conversation.findMany({
      where,
      include: {
        members: true,
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
      take: 200,
    });

    return rows.map((c) => {
      const me = c.members.find((m) => m.accountId === actor.account_id);
      const since = groupHistorySince({ conversationType: c.type, joinedAt: me?.joinedAt });
      const last = visibleLastMessage(c.messages[0], since);
      return {
        conversation_id: c.id,
        type: c.type,
        hotel_id: c.hotelId,
        branch_id: c.branchId,
        created_by_admin_id: c.createdByAdminId,
        last_message_at: last
          ? last.createdAt.toISOString()
          : (me?.joinedAt.toISOString() ?? c.lastMessageAt?.toISOString() ?? null),
        last_message: last
          ? { message_id: last.id, body: last.body, created_at: last.createdAt.toISOString() }
          : null,
        unread_count: me?.unreadCount ?? 0,
        can_send: me?.canSend ?? false,
      };
    });
  }

  async createOrReuse(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      type: string;
      peer_account_id?: string;
      peer_ai_instance_id?: string;
      contact_id?: string;
    },
  ) {
    let contact = null as Awaited<ReturnType<typeof this.prisma.contact.findUnique>>;
    if (input.contact_id) {
      contact = await this.prisma.contact.findUnique({ where: { id: input.contact_id } });
      if (!contact) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Contact not found");
      const view = this.policies.canViewContact(actor, {
        id: contact.id,
        hotel_owner_id: contact.hotelOwnerId,
        hotel_id: contact.hotelId,
        branch_id: contact.branchId,
        role: contact.role,
        account_id: contact.accountId,
        ai_instance_id: contact.aiInstanceId,
        created_by_admin_id: contact.createdByAdminId,
      });
      if (!view.allowed) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, view.reason ?? "contact denied");
      }
    }

    const peerAccountId = input.peer_account_id ?? contact?.accountId ?? null;
    const peerAiId = input.peer_ai_instance_id ?? contact?.aiInstanceId ?? null;
    const isAi = Boolean(peerAiId) || contact?.role === AccountRole.AI;

    // 服务员对 AI 只读；前台与经理共用可写会话
    const staffCanSend = !(actor.role === AccountRole.STAFF && isAi);

    const existing = await this.prisma.conversation.findFirst({
      where: {
        hotelId: input.hotel_id,
        branchId: input.branch_id,
        type: input.type,
        members: { some: { accountId: actor.account_id } },
        ...(peerAccountId
          ? { members: { every: { OR: [{ accountId: actor.account_id }, { accountId: peerAccountId }] } } }
          : {}),
      },
      include: { members: true },
    });
    if (existing) {
      const me = existing.members.find((m) => m.accountId === actor.account_id);
      return {
        conversation_id: existing.id,
        reused: true,
        can_send: me?.canSend ?? false,
        unread_count: me?.unreadCount ?? 0,
      };
    }

    if (!actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Missing hotel owner scope");
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.create({
        data: {
          hotelOwnerId: actor.hotel_owner_id!,
          hotelId: input.hotel_id,
          branchId: input.branch_id,
          type: input.type,
          createdByAdminId: actor.account_id,
        },
      });
      await tx.conversationMember.create({
        data: {
          conversationId: conv.id,
          accountId: actor.account_id,
          canSend: staffCanSend,
          unreadCount: 0,
        },
      });
      if (peerAccountId && peerAccountId !== actor.account_id) {
        await tx.conversationMember.create({
          data: {
            conversationId: conv.id,
            accountId: peerAccountId,
            canSend: true,
            unreadCount: 0,
          },
        });
      }
      return conv;
    });

    return {
      conversation_id: created.id,
      reused: false,
      can_send: staffCanSend,
      unread_count: 0,
    };
  }

  async listMessages(actor: AuthPrincipal, conversationId: string, cursor?: string, limit = 50) {
    const conv = await this.requireMember(actor, conversationId);
    const me = conv.members.find((member) => member.accountId === actor.account_id);
    const since = groupHistorySince({ conversationType: conv.type, joinedAt: me?.joinedAt });
    const createdAt: { gte?: Date; lt?: Date } = {};
    if (since) createdAt.gte = since;
    if (cursor) createdAt.lt = new Date(cursor);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 100),
      include: { sender: { select: { displayName: true, role: true, avatarId: true } } },
    });
    const mediaIds = rows.map((m) => m.mediaId).filter((id): id is string => Boolean(id));
    const mediaRows =
      mediaIds.length === 0
        ? []
        : await this.prisma.chatVoiceMedia.findMany({
            where: { id: { in: mediaIds } },
            select: { id: true, durationMs: true, mime: true, byteSize: true },
          });
    const mediaMap = new Map(mediaRows.map((row) => [row.id, row]));
    // AI 会话仍按看的人的界面语言显示；真人聊天保留发送者原语言，由用户按条翻译。
    const bodies = isAiChatType(conv.type)
      ? await this.translate.many(
          rows.map((m) => (m.mediaId ? "" : m.body)),
          this.translate.usageFor(actor),
        )
      : rows.map((m) => (m.mediaId ? "" : m.body));
    return rows.map((m, i) => {
      const media = m.mediaId ? mediaMap.get(m.mediaId) : undefined;
      return {
        message_id: m.id,
        conversation_id: m.conversationId,
        sender_type: m.senderType,
        sender_account_id: m.senderAccountId,
        sender_display_name: m.sender?.displayName ?? m.senderType,
        sender_avatar_id: m.sender?.avatarId ?? null,
        sender_role: m.sender?.role ?? m.senderType,
        body: m.mediaId ? m.body : (bodies[i] ?? m.body),
        action: m.action,
        media_id: m.mediaId,
        media_duration_ms: media?.durationMs ?? null,
        media_mime: media?.mime ?? null,
        media_byte_size: media?.byteSize ?? null,
        client_message_id: m.clientMessageId,
        created_at: m.createdAt.toISOString(),
      };
    });
  }

  async requireMember(actor: AuthPrincipal, conversationId: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: true },
    });
    if (!conv) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Conversation not found");

    if (actor.role === AccountRole.HOTEL_OWNER && actor.hotel_owner_id === conv.hotelOwnerId) {
      return conv;
    }
    if (
      actor.role === AccountRole.HOTEL_VP &&
      actor.hotel_owner_id === conv.hotelOwnerId &&
      (conv.type === "group_all" ||
        conv.type === "group_managers" ||
        conv.type === "group_vps" ||
        conv.members.some((m) => m.accountId === actor.account_id))
    ) {
      return conv;
    }
    if (
      actor.role === AccountRole.BRANCH_ADMIN &&
      actor.branch_id === conv.branchId &&
      (conv.createdByAdminId === actor.account_id ||
        conv.members.some((m) => m.accountId === actor.account_id))
    ) {
      return conv;
    }
    if (!conv.members.some((m) => m.accountId === actor.account_id)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Not a conversation member");
    }
    return conv;
  }
}
