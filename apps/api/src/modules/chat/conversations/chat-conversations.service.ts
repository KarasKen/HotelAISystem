import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ConversationArchiveStatus,
  ConversationType,
  ErrorReasonCode,
} from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { PrismaService } from "../../../prisma/prisma.service";

@Injectable()
export class ChatConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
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
      const last = c.messages[0];
      return {
        conversation_id: c.id,
        type: c.type,
        hotel_id: c.hotelId,
        branch_id: c.branchId,
        created_by_admin_id: c.createdByAdminId,
        last_message_at: c.lastMessageAt?.toISOString() ?? null,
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
    if (
      (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) &&
      input.type === ConversationType.AI_STAFF
    ) {
      // Staff/前台 may open read-only AI conversation but cannot create writable AI sessions
    }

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

    // Staff/前台 cannot create writable AI sessions
    const staffCanSend = !(
      (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) &&
      isAi
    );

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
    await this.mirrorSiblingAiNotifies(actor, conv);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 100),
      include: { sender: { select: { displayName: true, role: true } } },
    });
    return rows.map((m) => ({
      message_id: m.id,
      conversation_id: m.conversationId,
      sender_type: m.senderType,
      sender_account_id: m.senderAccountId,
      sender_display_name: m.sender?.displayName ?? m.senderType,
      sender_role: m.sender?.role ?? m.senderType,
      body: m.body,
      action: m.action,
      client_message_id: m.clientMessageId,
      created_at: m.createdAt.toISOString(),
    }));
  }

  /**
   * 同一客房 AI 的通知正文以经理/老板/服务员会话为准。
   * 前台若当时不在发送名单里，打开会话时把缺的全文补进自己的会话，避免只剩任务摘要。
   */
  private async mirrorSiblingAiNotifies(
    actor: AuthPrincipal,
    conv: {
      id: string;
      type: string;
      peerKey: string | null;
      hotelId: string;
      hotelOwnerId: string;
      branchId: string;
    },
  ) {
    if (conv.type !== ConversationType.AI_STAFF || !conv.peerKey?.startsWith("ai:")) return;
    const aiInstanceId = conv.peerKey.split(":")[1];
    if (!aiInstanceId) return;

    const siblings = await this.prisma.conversation.findMany({
      where: {
        hotelId: conv.hotelId,
        type: ConversationType.AI_STAFF,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        peerKey: { startsWith: `ai:${aiInstanceId}:` },
        NOT: { id: conv.id },
      },
      select: { id: true },
    });
    if (!siblings.length) return;

    const notifyActions = ["guest_service_notify", "guest_relay_notify"];
    const source = await this.prisma.message.findMany({
      where: {
        conversationId: { in: siblings.map((row) => row.id) },
        action: { in: notifyActions },
      },
      orderBy: { createdAt: "asc" },
      take: 100,
    });
    if (!source.length) return;

    const existing = await this.prisma.message.findMany({
      where: { conversationId: conv.id, action: { in: notifyActions } },
      select: { body: true },
    });
    const have = new Set(existing.map((row) => row.body));
    let newest: Date | null = null;
    for (const msg of source) {
      if (!msg.body.trim() || have.has(msg.body)) continue;
      have.add(msg.body);
      try {
        await this.prisma.message.create({
          data: {
            conversationId: conv.id,
            hotelOwnerId: conv.hotelOwnerId,
            hotelId: conv.hotelId,
            branchId: conv.branchId,
            senderType: msg.senderType,
            senderAccountId: msg.senderAccountId,
            receiverAccountId: actor.account_id,
            clientMessageId: `mirror-${msg.id}`,
            action: msg.action,
            body: msg.body,
            createdAt: msg.createdAt,
          },
        });
        if (!newest || msg.createdAt > newest) newest = msg.createdAt;
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code !== "P2002") throw error;
      }
    }
    if (newest) {
      await this.prisma.conversation.updateMany({
        where: {
          id: conv.id,
          OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: newest } }],
        },
        data: { lastMessageAt: newest },
      });
    }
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
