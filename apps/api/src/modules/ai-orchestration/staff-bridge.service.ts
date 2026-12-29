import { Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ConversationArchiveStatus,
  ConversationType,
  ErrorReasonCode,
} from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { ChatMessagesService } from "../chat/messages/chat-messages.service";
import { PrismaService } from "../../prisma/prisma.service";
import { GuestStayChatService } from "./guest-stay-chat.service";
import { TranslateService } from "../translate/translate.service";

/** AI ↔ 经理直聊：通知与转达 */
@Injectable()
export class StaffBridgeService {
  private readonly logger = new Logger(StaffBridgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: ChatMessagesService,
    private readonly guestStayChat: GuestStayChatService,
    private readonly translate: TranslateService,
  ) {}

  /** 优先本店创建该 AI 的经理，其次本店任意经理，再次老板 */
  async resolveManager(input: {
    hotel_id: string;
    branch_id: string;
    ai_account_id: string;
  }) {
    const ai = await this.prisma.account.findUnique({
      where: { id: input.ai_account_id },
      select: { createdByAdminId: true },
    });
    if (ai?.createdByAdminId) {
      const creator = await this.prisma.account.findFirst({
        where: {
          id: ai.createdByAdminId,
          hotelId: input.hotel_id,
          status: "active",
          role: { in: [AccountRole.BRANCH_ADMIN, AccountRole.HOTEL_OWNER] },
        },
      });
      if (creator) return creator;
    }

    const branchAdmin = await this.prisma.account.findFirst({
      where: {
        hotelId: input.hotel_id,
        branchId: input.branch_id,
        role: AccountRole.BRANCH_ADMIN,
        status: "active",
      },
      orderBy: { createdAt: "asc" },
    });
    if (branchAdmin) return branchAdmin;

    const owner = await this.prisma.account.findFirst({
      where: {
        hotelId: input.hotel_id,
        role: AccountRole.HOTEL_OWNER,
        status: "active",
      },
      orderBy: { createdAt: "asc" },
    });
    if (owner) return owner;

    throw new PersistenceError(
      ErrorReasonCode.NOT_FOUND,
      "未找到可通知的经理或老板账号",
    );
  }

  private async resolveAiInstanceId(actor: AuthPrincipal, branchId: string) {
    const contact = await this.prisma.contact.findFirst({
      where: {
        hotelId: actor.hotel_id ?? undefined,
        accountId: actor.account_id,
        aiInstanceId: { not: null },
      },
      select: { aiInstanceId: true },
    });
    if (contact?.aiInstanceId) return contact.aiInstanceId;
    const account = await this.prisma.account.findUnique({
      where: { id: actor.account_id },
      select: { displayName: true },
    });
    const instance = await this.prisma.aIInstance.findFirst({
      where: {
        hotelId: actor.hotel_id ?? undefined,
        branchId,
        displayName: account?.displayName,
        status: "active",
      },
      orderBy: { createdAt: "desc" },
    });
    return instance?.id ?? null;
  }

  async ensureConversation(
    actor: AuthPrincipal,
    peerAccountId: string,
    branchId: string,
    opts?: { peerCanSend?: boolean },
  ) {
    if (!actor.hotel_id || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "当前账号没有酒店范围");
    }
    const peerCanSend = opts?.peerCanSend ?? true;
    const aiInstanceId = await this.resolveAiInstanceId(actor, branchId);
    // 与通讯录/会话列表一致：ai:{instanceId}:{peerAccountId}
    const peerKey = aiInstanceId
      ? `ai:${aiInstanceId}:${peerAccountId}`
      : this.directKey(actor.account_id, peerAccountId);
    const withMembers = { members: true } as const;

    // 只往活跃会话写通知。旧实现按 peerKey 裸查，会把开房后的新消息写进退房回收站里的会话，
    // 列表只看 ACTIVE → 就变成「有任务、暂无消息」。
    let conversation = await this.prisma.conversation.findFirst({
      where: {
        hotelId: actor.hotel_id,
        peerKey,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
      },
      include: withMembers,
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
    });
    if (!conversation) {
      conversation = await this.prisma.conversation.findFirst({
        where: {
          hotelId: actor.hotel_id,
          type: ConversationType.AI_STAFF,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
          members: { some: { accountId: actor.account_id } },
          AND: [{ members: { some: { accountId: peerAccountId } } }],
        },
        include: withMembers,
        orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      });
    }

    // 开房后新通知只写 ACTIVE；没有则新建空会话。上住正文留在回收站，绝不拉回。
    if (!conversation) {
      conversation = await this.prisma.$transaction(async (tx) => {
        const created = await tx.conversation.create({
          data: {
            hotelOwnerId: actor.hotel_owner_id!,
            hotelId: actor.hotel_id!,
            branchId,
            type: ConversationType.AI_STAFF,
            peerKey,
            createdByAdminId: null,
          },
        });
        await tx.conversationMember.createMany({
          data: [
            {
              conversationId: created.id,
              accountId: actor.account_id,
              canSend: true,
              unreadCount: 0,
            },
            {
              conversationId: created.id,
              accountId: peerAccountId,
              canSend: peerCanSend,
              unreadCount: 0,
            },
          ],
        });
        return tx.conversation.findUniqueOrThrow({
          where: { id: created.id },
          include: withMembers,
        });
      });
    } else {
      await this.ensureMember(conversation.id, actor.account_id, true);
      await this.ensureMember(conversation.id, peerAccountId, peerCanSend);
      if (!conversation.peerKey || conversation.peerKey !== peerKey) {
        await this.prisma.conversation.update({
          where: { id: conversation.id },
          data: { peerKey },
        });
      }
    }
    return conversation;
  }

  /** 本店只读接收人：仅服务员。前台并入经理会话，不再单独建副本。 */
  private async listBranchStaffReaders(input: {
    hotel_id: string;
    branch_id: string;
  }) {
    return this.prisma.account.findMany({
      where: {
        hotelId: input.hotel_id,
        branchId: input.branch_id,
        role: AccountRole.STAFF,
        status: "active",
      },
      select: { id: true, displayName: true, role: true },
    });
  }

  /** 同分区前台：加入经理 AI 会话，共享正文与发送权 */
  private async listBranchFrontDesks(input: {
    hotel_id: string;
    branch_id: string;
  }) {
    return this.prisma.account.findMany({
      where: {
        hotelId: input.hotel_id,
        branchId: input.branch_id,
        role: AccountRole.FRONT_DESK,
        status: "active",
      },
      select: { id: true },
    });
  }

  async notifyManager(
    actor: AuthPrincipal,
    input: {
      branch_id: string;
      kind: "room_service" | "relay";
      guest_text: string;
      summary?: string;
      task_id?: string | null;
      room_label?: string | null;
    },
  ) {
    const manager = await this.resolveManager({
      hotel_id: actor.hotel_id!,
      branch_id: input.branch_id,
      ai_account_id: actor.account_id,
    });
    // 有房间号才带，没有就不提
    const roomNumber = input.room_label?.trim() || "";
    const room = roomNumber ? `（房间 ${roomNumber}）` : "";
    const head =
      input.kind === "room_service"
        ? `【客房服务】客人提出服务需求${room}`
        : `【客人转达】请协助回复客人${room}`;
    const lines = [
      head,
      roomNumber ? `房间号：${roomNumber}` : null,
      input.summary ? `摘要：${input.summary}` : null,
      `客人原话：${input.guest_text}`,
      input.task_id ? `任务编号：${input.task_id}` : null,
      input.kind === "relay"
        ? "请直接在此会话回复，我会转述给客人。"
        : "请安排处理；进度可在任务看板查看。",
    ].filter(Boolean);
    const body = lines.join("\n");
    const action = input.kind === "room_service" ? "guest_service_notify" : "guest_relay_notify";

    const conv = await this.ensureConversation(actor, manager.id, input.branch_id, {
      peerCanSend: true,
    });
    // 前台与经理共用同一会话：先入会再发消息，未读与正文自然共享
    const frontDesks = await this.listBranchFrontDesks({
      hotel_id: actor.hotel_id!,
      branch_id: input.branch_id,
    });
    let frontDeskJoined = 0;
    for (const desk of frontDesks) {
      if (desk.id === manager.id) continue;
      await this.ensureMember(conv.id, desk.id, true);
      frontDeskJoined += 1;
    }
    try {
      const sent = await this.messages.send(actor, {
        conversation_id: conv.id,
        client_message_id: `ai-notify-${randomUUID()}`,
        body,
        action,
        receiver_account_id: manager.id,
      });

      // 同步给酒店老板：可回复的 AI 会话（与经理同文案）
      let ownerNotified = false;
      const owner = await this.prisma.account.findFirst({
        where: {
          hotelId: actor.hotel_id!,
          role: AccountRole.HOTEL_OWNER,
          status: "active",
        },
        select: { id: true },
      });
      if (owner && owner.id !== manager.id) {
        try {
          const ownerConv = await this.ensureConversation(actor, owner.id, input.branch_id, {
            peerCanSend: true,
          });
          await this.messages.send(actor, {
            conversation_id: ownerConv.id,
            client_message_id: `ai-notify-owner-${owner.id}-${randomUUID()}`,
            body,
            action,
            receiver_account_id: owner.id,
          });
          ownerNotified = true;
        } catch (error) {
          this.logger.warn(
            `notify owner ${owner.id} failed: ${error instanceof Error ? error.message : "unknown"}`,
          );
        }
      }

      // 同步给本店服务员：只读 AI 会话副本
      const readers = await this.listBranchStaffReaders({
        hotel_id: actor.hotel_id!,
        branch_id: input.branch_id,
      });
      let staffNotified = 0;
      for (const reader of readers) {
        if (reader.id === manager.id) continue;
        try {
          const readerConv = await this.ensureConversation(actor, reader.id, input.branch_id, {
            peerCanSend: false,
          });
          await this.messages.send(actor, {
            conversation_id: readerConv.id,
            client_message_id: `ai-notify-${reader.role}-${reader.id}-${randomUUID()}`,
            body,
            action,
            receiver_account_id: reader.id,
          });
          staffNotified += 1;
        } catch (error) {
          this.logger.warn(
            `notify ${reader.role} ${reader.id} failed: ${error instanceof Error ? error.message : "unknown"}`,
          );
        }
      }

      return {
        manager_account_id: manager.id,
        manager_name: manager.displayName,
        conversation_id: conv.id,
        message_id: sent.message_id,
        owner_notified: ownerNotified,
        staff_notified: staffNotified,
        front_desk_joined: frontDeskJoined,
      };
    } catch (error) {
      this.logger.warn(
        `notify manager failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      throw error;
    }
  }

  /**
   * 员工（经理/老板/前台）在 AI 会话里的回复 → 客房 AI 转述给客人。
   * 服务端落库：每条员工回复在对客 AI 会话里生成一条幂等气泡（client_message_id = staff-relay:{员工消息id}），
   * 只返回「本次新转述」的条目；刷新页面可从对客历史读到，不再依赖前端游标
   * （旧实现首次无锚点时会把第一条回复当锚点吞掉）。
   * afterMessageId 仅为兼容旧客户端，已忽略。
   */
  async listPendingStaffReplies(actor: AuthPrincipal, _afterMessageId?: string | null) {
    type Item = {
      message_id: string;
      guest_message_id: string;
      body: string;
      created_at: string;
      paraphrase: string;
    };
    const empty = { items: [] as Item[], anchor_message_id: null as string | null };
    if (!actor.hotel_id) return empty;

    const ctx = await this.guestStayChat.resolveActiveStay(actor);
    if (!ctx) return empty;
    const aiAccountId = await this.guestStayChat.resolveAiAccountId(actor, ctx);
    if (!aiAccountId) return empty;
    const guestConv = await this.guestStayChat.findActiveGuestAiConversation(ctx);
    if (!guestConv) return empty;

    const convs = await this.prisma.conversation.findMany({
      where: {
        hotelId: actor.hotel_id,
        type: ConversationType.AI_STAFF,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        members: { some: { accountId: aiAccountId } },
      },
      select: { id: true },
    });
    if (!convs.length) return empty;

    const rows = await this.prisma.message.findMany({
      where: {
        conversationId: { in: convs.map((c) => c.id) },
        senderAccountId: { not: aiAccountId },
        senderType: {
          in: [AccountRole.BRANCH_ADMIN, AccountRole.HOTEL_OWNER, AccountRole.FRONT_DESK],
        },
        // 只转述本次对客会话开始之后的回复，不翻旧住次
        createdAt: { gte: guestConv.createdAt },
      },
      orderBy: { createdAt: "asc" },
      take: 50,
    });
    const candidates = rows.filter((row) => !String(row.action ?? "").includes("notify"));
    if (!candidates.length) return empty;

    const relayedKeys = new Set(
      (
        await this.prisma.message.findMany({
          where: {
            conversationId: guestConv.id,
            senderAccountId: aiAccountId,
            clientMessageId: { in: candidates.map((row) => `staff-relay:${row.id}`) },
          },
          select: { clientMessageId: true },
        })
      ).map((row) => row.clientMessageId),
    );

    const items: Item[] = [];
    for (const row of candidates) {
      const key = `staff-relay:${row.id}`;
      if (relayedKeys.has(key)) continue;
      const who =
        row.senderType === AccountRole.FRONT_DESK
          ? "前台"
          : row.senderType === AccountRole.HOTEL_OWNER
            ? "老板"
            : "经理";
      // 库里存原文（客人换语言后历史能重新翻）；当场显示的按客人当前界面语言
      const paraphrase = `${who}回复您：${row.body}`;
      try {
        const bubble = await this.guestStayChat.appendAiBubble(ctx, aiAccountId, guestConv.id, {
          client_message_id: key,
          body: paraphrase,
        });
        const usage = this.translate.usageFor(actor);
        items.push({
          message_id: row.id,
          guest_message_id: bubble.id,
          body: await this.translate.one(row.body, usage),
          created_at: bubble.createdAt.toISOString(),
          paraphrase: await this.translate.one(paraphrase, usage),
        });
      } catch (error) {
        this.logger.warn(
          `relay staff reply ${row.id} failed: ${error instanceof Error ? error.message : "unknown"}`,
        );
      }
    }
    return { items, anchor_message_id: items[items.length - 1]?.message_id ?? null };
  }

  private async ensureMember(conversationId: string, accountId: string, canSend = true) {
    await this.prisma.conversationMember.upsert({
      where: { conversationId_accountId: { conversationId, accountId } },
      create: { conversationId, accountId, canSend, unreadCount: 0 },
      update: { canSend },
    });
  }

  private directKey(a: string, b: string) {
    return ["direct", ...[a, b].sort()].join(":");
  }
}
