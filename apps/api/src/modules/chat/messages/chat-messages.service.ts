import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ConversationType, ErrorReasonCode, MessageAction } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { AccessAuditService } from "../../access-control/access-audit.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { RealtimeGateway } from "../../realtime/realtime.gateway";
import { groupHistorySince, messageVisibleSince } from "../history-visibility";

/** 最长 1 分钟；约 16kbps Opus ≈ 120KB，放宽到 256KB 容错 */
const VOICE_MAX_MS = 60_000;
const VOICE_MAX_BYTES = 256_000;
const VOICE_MIME_OK = /^(audio\/webm|audio\/ogg|audio\/mp4|audio\/mpeg|audio\/wav)(;.*)?$/i;

export type ChatOutgoingVoice = {
  mime: string;
  data_base64: string;
  duration_ms: number;
};

export type ChatOutgoingMessage = {
  conversation_id: string;
  client_message_id: string;
  /** 文本 / 任务卡正文；语音可省略，服务端会写成「语音 N″」 */
  body?: string;
  action?: string;
  receiver_account_id?: string;
  voice?: ChatOutgoingVoice;
};

function formatVoiceBody(durationMs: number): string {
  const sec = Math.max(1, Math.min(60, Math.round(durationMs / 1000)));
  return `语音 ${sec}″`;
}

@Injectable()
export class ChatMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly accessAudit: AccessAuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** 文本、语音、任务卡都走这里，不再分叉入口 */
  async send(actor: AuthPrincipal, input: ChatOutgoingMessage) {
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
        me?.canSend ??
        (actor.role === AccountRole.HOTEL_OWNER ||
          actor.role === AccountRole.HOTEL_VP ||
          actor.role === AccountRole.AI),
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

    if (actor.role === AccountRole.STAFF && targetIsAi) {
      await this.accessAudit.recordDenial({
        actor,
        action: "chat.message.send",
        reason: "staff_to_ai_blocked",
        targetType: "conversation",
        targetId: conv.id,
      });
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "staff cannot send to AI");
    }

    const action = (input.action ?? (input.voice ? MessageAction.VOICE : MessageAction.TEXT)).trim();
    const prepared = await this.preparePayload(actor, conv.id, conv.hotelId, action, input);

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
            action: prepared.action,
            body: prepared.body,
            mediaId: prepared.mediaId,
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
        account_ids: [...new Set(conv.members.map((member) => member.accountId).filter(Boolean))],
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
        action: created.action,
        body: created.body,
        media_id: created.mediaId,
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
            action: existing.action,
            body: existing.body,
            media_id: existing.mediaId,
            created_at: existing.createdAt.toISOString(),
            idempotent: true,
          };
        }
      }
      throw err;
    }
  }

  async getVoiceMedia(actor: AuthPrincipal, mediaId: string) {
    const media = await this.prisma.chatVoiceMedia.findUnique({ where: { id: mediaId } });
    if (!media) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "语音不存在");

    const conv = await this.prisma.conversation.findUnique({
      where: { id: media.conversationId },
      include: { members: true },
    });
    if (!conv) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "会话不存在");

    const me = conv.members.find((m) => m.accountId === actor.account_id);
    const elevatedOk =
      (actor.role === AccountRole.HOTEL_OWNER || actor.role === AccountRole.HOTEL_VP) &&
      actor.hotel_owner_id === conv.hotelOwnerId;
    if (!me && !elevatedOk && actor.role !== AccountRole.AI) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权收听这条语音");
    }

    const linked = await this.prisma.message.findFirst({
      where: { conversationId: conv.id, mediaId },
      select: { createdAt: true },
    });
    const since = groupHistorySince({ conversationType: conv.type, joinedAt: me?.joinedAt });
    if (linked && !messageVisibleSince(linked.createdAt, since)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权收听这条语音");
    }

    return {
      media_id: media.id,
      mime: media.mime,
      duration_ms: media.durationMs,
      byte_size: media.byteSize,
      data_base64: Buffer.from(media.data).toString("base64"),
    };
  }

  private async preparePayload(
    actor: AuthPrincipal,
    conversationId: string,
    hotelId: string,
    action: string,
    input: ChatOutgoingMessage,
  ): Promise<{ action: string; body: string; mediaId: string | null }> {
    if (action === MessageAction.VOICE || input.voice) {
      const voice = input.voice;
      if (!voice) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "语音消息缺少音频");
      }
      const durationMs = Math.round(Number(voice.duration_ms) || 0);
      if (durationMs < 300) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "说话时间太短");
      }
      if (durationMs > VOICE_MAX_MS + 500) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "语音最长 1 分钟");
      }
      const mime = (voice.mime || "").trim() || "audio/webm";
      if (!VOICE_MIME_OK.test(mime)) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "不支持的语音格式");
      }
      const raw = voice.data_base64.replace(/\s+/g, "");
      let bytes: Buffer;
      try {
        bytes = Buffer.from(raw, "base64");
      } catch {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "语音数据无法解析");
      }
      if (!bytes.length) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "语音是空的");
      }
      if (bytes.length > VOICE_MAX_BYTES) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "语音太大了，请再说短一点");
      }
      const media = await this.prisma.chatVoiceMedia.create({
        data: {
          hotelId,
          conversationId,
          createdByAccountId: actor.account_id,
          mime: mime.split(";")[0] ?? "audio/webm",
          data: new Uint8Array(bytes),
          durationMs,
          byteSize: bytes.length,
        },
      });
      return {
        action: MessageAction.VOICE,
        body: formatVoiceBody(durationMs),
        mediaId: media.id,
      };
    }

    const body = (input.body ?? "").trim();
    if (!body) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "消息不能为空");
    }
    return {
      action: action || MessageAction.TEXT,
      body: body.slice(0, 4000),
      mediaId: null,
    };
  }
}
