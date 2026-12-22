import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { loadApiEnv } from "@hotel/config";
import {
  AccountRole,
  ConversationArchiveStatus,
  ConversationType,
  ErrorReasonCode,
  TaskArchiveStatus,
  TaskStatus,
} from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { TokenService } from "../auth/token.service";

const CODE_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class StayBindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
  ) {}

  private hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  async createStay(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      room_id: string;
      check_in_at?: string;
    },
  ) {
    this.assertStaffScope(actor, input.hotel_id, input.branch_id);
    const room = await this.prisma.room.findFirst({
      where: { id: input.room_id, hotelId: input.hotel_id, branchId: input.branch_id },
    });
    if (!room) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Room not found in hotel/branch");
    }

    const stay = await this.prisma.stay.create({
      data: {
        hotelOwnerId: room.hotelOwnerId,
        hotelId: room.hotelId,
        branchId: room.branchId,
        roomId: room.id,
        checkInAt: input.check_in_at ? new Date(input.check_in_at) : new Date(),
        status: "active",
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: "stay.create",
      targetType: "stay",
      targetId: stay.id,
      afterSummary: { room_id: stay.roomId, status: stay.status },
    });

    return this.serializeStay(stay);
  }

  async checkout(actor: AuthPrincipal, stayId: string) {
    const stay = await this.requireStay(stayId);
    this.assertStaffScope(actor, stay.hotelId, stay.branchId);
    if (stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Stay is not active");
    }

    const now = new Date();
    const terminal = [TaskStatus.COMPLETED, TaskStatus.CLOSED];
    const archiveSummary = {
      recycled_conversations: 0,
      recycled_tasks: 0,
      completed_library_tasks: 0,
    };

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.stay.update({
        where: { id: stayId },
        data: { status: "checked_out", checkOutAt: now },
      });
      await tx.guestBinding.updateMany({
        where: { stayId, status: "active", unboundAt: null },
        data: {
          status: "revoked",
          writeEnabled: false,
          unboundAt: now,
          revokeReason: "checkout",
        },
      });
      await tx.stayBindingCode.updateMany({
        where: { stayId, consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });

      // 房内无客：该住次聊天与未完成任务失去履约意义 → 回收站；已完成进历史库。
      const recycledConversations = await tx.conversation.updateMany({
        where: {
          stayId,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
        },
        data: {
          archiveStatus: ConversationArchiveStatus.RECYCLED,
          recycledAt: now,
        },
      });
      archiveSummary.recycled_conversations = recycledConversations.count;

      const stayTaskScope = {
        OR: [{ stayId }, { stayId: null, roomId: stay.roomId }],
        hotelId: stay.hotelId,
        branchId: stay.branchId,
      };

      const recycledTasks = await tx.task.updateMany({
        where: {
          ...stayTaskScope,
          archiveStatus: TaskArchiveStatus.ACTIVE,
          status: { notIn: terminal },
        },
        data: {
          stayId,
          archiveStatus: TaskArchiveStatus.RECYCLED,
          recycledAt: now,
        },
      });
      archiveSummary.recycled_tasks = recycledTasks.count;

      const completedLibrary = await tx.task.updateMany({
        where: {
          ...stayTaskScope,
          status: { in: terminal },
          archiveStatus: { in: [TaskArchiveStatus.ACTIVE, TaskArchiveStatus.RECYCLED] },
        },
        data: {
          stayId,
          archiveStatus: TaskArchiveStatus.COMPLETED_LIBRARY,
          completedLibraryAt: now,
          recycledAt: null,
        },
      });
      archiveSummary.completed_library_tasks = completedLibrary.count;

      return next;
    });

    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: AuditActions.REMOTE_BINDING_REVOKE,
      targetType: "stay",
      targetId: stayId,
      afterSummary: { reason: "checkout", write_enabled: false },
    });
    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: AuditActions.STAY_CHECKOUT_ARCHIVE,
      targetType: "stay",
      targetId: stayId,
      afterSummary: archiveSummary,
    });

    return this.serializeStay(updated);
  }

  async issueOneTimeCode(actor: AuthPrincipal, stayId: string) {
    const stay = await this.requireStay(stayId);
    this.assertStaffScope(actor, stay.hotelId, stay.branchId);
    if (stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Stay inactive");
    }

    const plaintext = randomBytes(16).toString("base64url");
    const row = await this.prisma.stayBindingCode.create({
      data: {
        hotelOwnerId: stay.hotelOwnerId,
        hotelId: stay.hotelId,
        branchId: stay.branchId,
        stayId: stay.id,
        roomId: stay.roomId,
        codeHash: this.hash(plaintext),
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: "stay.binding_code.issue",
      targetType: "stay_binding_code",
      targetId: row.id,
      afterSummary: { stay_id: stayId, expires_at: row.expiresAt.toISOString() },
    });

    return {
      code_id: row.id,
      code: plaintext,
      stay_id: stay.id,
      room_id: stay.roomId,
      hotel_id: stay.hotelId,
      expires_at: row.expiresAt.toISOString(),
    };
  }

  async consumeOneTimeCode(input: {
    code: string;
    guest_label?: string;
  }) {
    const codeHash = this.hash(input.code);
    const row = await this.prisma.stayBindingCode.findFirst({
      where: { codeHash },
      include: { stay: true },
    });
    if (!row || row.revokedAt || row.consumedAt) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "One-time code already used or invalid");
    }
    if (row.expiresAt.getTime() < Date.now()) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "One-time code expired");
    }
    if (row.stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Stay inactive");
    }

    const guestToken = randomBytes(32).toString("base64url");
    const tokenHash = this.hash(guestToken);

    const result = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.stayBindingCode.updateMany({
        where: { id: row.id, consumedAt: null, revokedAt: null },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new PersistenceError(ErrorReasonCode.CONFLICT, "One-time code already used");
      }

      const guest = await tx.account.create({
        data: {
          hotelOwnerId: row.hotelOwnerId,
          hotelId: row.hotelId,
          branchId: row.branchId,
          role: AccountRole.GUEST,
          displayName: input.guest_label?.slice(0, 64) || "Guest",
          status: "active",
          capabilities: [],
        },
      });

      const binding = await tx.guestBinding.create({
        data: {
          hotelOwnerId: row.hotelOwnerId,
          hotelId: row.hotelId,
          branchId: row.branchId,
          stayId: row.stayId,
          guestAccountId: guest.id,
          roomId: row.roomId,
          guestLabel: input.guest_label?.slice(0, 64) ?? null,
          tokenHash,
          status: "active",
          writeEnabled: true,
          boundAt: new Date(),
        },
      });

      return { guest, binding };
    });

    const sessionId = this.tokens.newSessionId();
    const pair = this.tokens.buildTokenPair({
      accountId: result.guest.id,
      hotelOwnerId: result.binding.hotelOwnerId,
      hotelId: result.binding.hotelId,
      branchId: result.binding.branchId,
      role: AccountRole.GUEST,
      purpose: "guest",
      sessionVersion: 0,
      capabilities: [`binding:${result.binding.id}`, `stay:${result.binding.stayId}`],
      sessionId,
    });
    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        accountId: result.guest.id,
        purpose: "guest",
        refreshTokenHash: this.tokens.hashRefreshToken(pair.refresh_token),
        sessionVersion: 0,
        expiresAt: new Date(Date.now() + loadApiEnv().JWT_REFRESH_TTL_SECONDS * 1000),
      },
    });

    await this.audit.append({
      hotelOwnerId: result.binding.hotelOwnerId,
      hotelId: result.binding.hotelId,
      branchId: result.binding.branchId,
      action: "guest_binding.create",
      targetType: "guest_binding",
      targetId: result.binding.id,
      afterSummary: {
        stay_id: result.binding.stayId,
        room_id: result.binding.roomId,
        binding_id: result.binding.id,
      },
    });

    return {
      binding_id: result.binding.id,
      stay_id: result.binding.stayId,
      room_id: result.binding.roomId,
      hotel_id: result.binding.hotelId,
      branch_id: result.binding.branchId,
      guest_account_id: result.guest.id,
      ui_locale: result.guest.uiLocale,
      restricted_token: guestToken,
      access_token: pair.access_token,
      refresh_token: pair.refresh_token,
      token_type: pair.token_type,
      expires_in: pair.expires_in,
    };
  }

  async listBindings(actor: AuthPrincipal, stayId: string) {
    const stay = await this.requireStay(stayId);
    this.assertStaffScope(actor, stay.hotelId, stay.branchId);
    const rows = await this.prisma.guestBinding.findMany({
      where: { stayId },
      orderBy: { boundAt: "desc" },
    });
    return rows.map((b) => this.serializeBinding(b));
  }

  async revokeBinding(
    actor: AuthPrincipal,
    bindingId: string,
    reason = "hotel_revoke",
  ) {
    const binding = await this.prisma.guestBinding.findUnique({ where: { id: bindingId } });
    if (!binding) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Binding not found");
    }
    this.assertStaffScope(actor, binding.hotelId, binding.branchId);
    if (binding.unboundAt) {
      return this.serializeBinding(binding);
    }

    const updated = await this.prisma.guestBinding.update({
      where: { id: bindingId },
      data: {
        status: "revoked",
        writeEnabled: false,
        unboundAt: new Date(),
        revokeReason: reason,
      },
    });

    await this.prisma.account.update({
      where: { id: binding.guestAccountId },
      data: { sessionVersion: { increment: 1 }, status: "revoked" },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: binding.hotelOwnerId,
      hotelId: binding.hotelId,
      branchId: binding.branchId,
      action: AuditActions.REMOTE_BINDING_REVOKE,
      targetType: "guest_binding",
      targetId: bindingId,
      afterSummary: { reason, stay_id: binding.stayId },
    });

    return this.serializeBinding(updated);
  }

  async selfUnbind(guestToken: string) {
    const binding = await this.resolveByToken(guestToken);
    if (binding.unboundAt) return this.serializeBinding(binding);
    const updated = await this.prisma.guestBinding.update({
      where: { id: binding.id },
      data: {
        status: "revoked",
        writeEnabled: false,
        unboundAt: new Date(),
        revokeReason: "guest_unbind",
      },
    });
    await this.prisma.account.update({
      where: { id: binding.guestAccountId },
      data: { sessionVersion: { increment: 1 } },
    });
    await this.audit.append({
      hotelOwnerId: binding.hotelOwnerId,
      hotelId: binding.hotelId,
      branchId: binding.branchId,
      actor: {
        account_id: binding.guestAccountId,
        hotel_owner_id: binding.hotelOwnerId,
        hotel_id: binding.hotelId,
        branch_id: binding.branchId,
        role: AccountRole.GUEST,
        purpose: "guest",
        session_version: 0,
        capabilities: [],
        managed_branch_ids: [],
      },
      action: AuditActions.REMOTE_BINDING_REVOKE,
      targetType: "guest_binding",
      targetId: binding.id,
      afterSummary: { reason: "guest_unbind" },
    });
    return this.serializeBinding(updated);
  }

  async resolveByToken(token: string) {
    const binding = await this.prisma.guestBinding.findUnique({
      where: { tokenHash: this.hash(token) },
    });
    if (!binding) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid guest token");
    }
    return binding;
  }

  private async requireStay(stayId: string) {
    const stay = await this.prisma.stay.findUnique({ where: { id: stayId } });
    if (!stay) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Stay not found");
    }
    return stay;
  }

  private assertStaffScope(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id) return;
    }
    if (
      actor.role === AccountRole.BRANCH_ADMIN ||
      actor.role === AccountRole.FRONT_DESK ||
      actor.role === AccountRole.SYSTEM_ADMIN ||
      actor.role === AccountRole.OPS_ADMIN
    ) {
      if (actor.hotel_id === hotelId && (!actor.branch_id || actor.branch_id === branchId)) {
        return;
      }
      if (!actor.hotel_id && (actor.role === AccountRole.SYSTEM_ADMIN || actor.role === AccountRole.OPS_ADMIN)) {
        return;
      }
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Outside stay management scope");
  }

  /**
   * 对客房 AI 下达「开放」：只把 AI 标为 serviceOpen，不要求绑房。
   * 若已绑房且尚无活跃住次，则顺带建住次并签发入住码（给客人扫码用）。
   */
  async openStayForRoomAi(actor: AuthPrincipal, aiInstanceId: string) {
    const ai = await this.requireRoomAi(aiInstanceId);
    this.assertStaffScope(actor, ai.hotelId, ai.branchId);

    await this.prisma.aIInstance.update({
      where: { id: ai.id },
      data: { serviceOpen: true },
    });

    // 开房=新客人：上住正文留在回收站，活跃侧清成空白，不把旧聊天拉回来。
    await this.startFreshRoomAiConversations(ai.id, ai.hotelId, ai.branchId);

    let stay: Awaited<ReturnType<typeof this.prisma.stay.findFirst>> = null;
    let issued: { code: string; expires_at: string } | null = null;

    if (ai.roomId) {
      stay = await this.prisma.stay.findFirst({
        where: { roomId: ai.roomId, status: "active" },
        orderBy: { checkInAt: "desc" },
      });
      if (!stay) {
        stay = await this.prisma.stay.create({
          data: {
            hotelOwnerId: ai.hotelOwnerId,
            hotelId: ai.hotelId,
            branchId: ai.branchId,
            roomId: ai.roomId,
            checkInAt: new Date(),
            status: "active",
          },
        });
      }
      issued = await this.issueOneTimeCode(actor, stay.id);
    }

    await this.audit.append({
      actor,
      hotelOwnerId: ai.hotelOwnerId,
      hotelId: ai.hotelId,
      branchId: ai.branchId,
      action: AuditActions.REMOTE_BINDING_ISSUE,
      targetType: "ai_instance",
      targetId: ai.id,
      afterSummary: {
        service_open: true,
        room_id: ai.roomId,
        stay_id: stay?.id ?? null,
      },
    });

    return {
      ...(stay ? this.serializeStay(stay) : {
        stay_id: null,
        hotel_id: ai.hotelId,
        branch_id: ai.branchId,
        room_id: null,
        status: "service_open",
        check_in_at: null,
        check_out_at: null,
      }),
      ai_instance_id: ai.id,
      ai_display_name: ai.displayName,
      service_open: true,
      binding_code: issued?.code ?? null,
      binding_code_expires_at: issued?.expires_at ?? null,
    };
  }

  /**
   * 对客房 AI 下达「退房」：关闭 serviceOpen，并按退房规则归档该 AI 的任务与聊天。
   * 若绑房且有活跃住次，同时办理住次退房。
   */
  async checkoutStayForRoomAi(actor: AuthPrincipal, aiInstanceId: string) {
    const ai = await this.requireRoomAi(aiInstanceId);
    this.assertStaffScope(actor, ai.hotelId, ai.branchId);

    // 先关服务（灰显），再办住次/归档，避免归档失败时整单无反馈
    await this.prisma.aIInstance.update({
      where: { id: ai.id },
      data: { serviceOpen: false },
    });

    let stayResult: Awaited<ReturnType<typeof this.checkout>> | null = null;
    if (ai.roomId) {
      const stay = await this.prisma.stay.findFirst({
        where: { roomId: ai.roomId, status: "active" },
        orderBy: { checkInAt: "desc" },
      });
      if (stay) {
        try {
          stayResult = await this.checkout(actor, stay.id);
        } catch {
          // 住次退房失败不阻断「关闭 AI 服务」
        }
      }
    }

    let archiveSummary = {
      recycled_conversations: 0,
      recycled_tasks: 0,
      completed_library_tasks: 0,
    };
    try {
      archiveSummary = await this.archiveRoomAiArtifacts(ai.id, ai.hotelId, ai.branchId);
    } catch {
      // 归档失败时服务已关闭，前端仍应看到未开放
    }

    await this.audit.append({
      actor,
      hotelOwnerId: ai.hotelOwnerId,
      hotelId: ai.hotelId,
      branchId: ai.branchId,
      action: AuditActions.STAY_CHECKOUT_ARCHIVE,
      targetType: "ai_instance",
      targetId: ai.id,
      afterSummary: { service_open: false, ...archiveSummary },
    });

    return {
      ...(stayResult ?? {
        stay_id: null,
        hotel_id: ai.hotelId,
        branch_id: ai.branchId,
        room_id: ai.roomId,
        status: "checked_out",
        check_in_at: null,
        check_out_at: new Date().toISOString(),
      }),
      ai_instance_id: ai.id,
      ai_display_name: ai.displayName,
      service_open: false,
      archive: archiveSummary,
    };
  }

  async stayStatusForRoomAi(actor: AuthPrincipal, aiInstanceId: string) {
    const ai = await this.requireRoomAi(aiInstanceId);
    this.assertStaffScope(actor, ai.hotelId, ai.branchId);
    const stay = ai.roomId
      ? await this.prisma.stay.findFirst({
          where: { roomId: ai.roomId, status: "active" },
          orderBy: { checkInAt: "desc" },
        })
      : null;
    return {
      ai_instance_id: ai.id,
      ai_display_name: ai.displayName,
      ai_kind: ai.kind,
      room_id: ai.roomId,
      service_open: ai.serviceOpen,
      stay: stay ? this.serializeStay(stay) : null,
    };
  }

  /**
   * 开房=新客人：把仍停在 ACTIVE 的上住正文会话重新归档，回收站旧会话不拉回。
   */
  private async startFreshRoomAiConversations(aiInstanceId: string, hotelId: string, branchId: string) {
    const now = new Date();
    // 员工侧 AI 会话 + 对客 guest↔AI 会话一并归档，开房后活跃页空白（旧内容只在回收站）
    await this.prisma.conversation.updateMany({
      where: {
        hotelId,
        branchId,
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        OR: [
          {
            type: "ai_staff",
            messages: { some: {} },
            OR: [
              { peerKey: { startsWith: `ai:${aiInstanceId}:` } },
              { peerKey: `ai:${aiInstanceId}` },
            ],
          },
          {
            type: ConversationType.GUEST_AI,
            OR: [
              { peerKey: `guest_ai:ai:${aiInstanceId}` },
              { peerKey: { startsWith: `guest_ai:ai:${aiInstanceId}:` } },
            ],
          },
        ],
      },
      data: {
        archiveStatus: ConversationArchiveStatus.RECYCLED,
        recycledAt: now,
      },
    });

    const ai = await this.prisma.aIInstance.findUnique({
      where: { id: aiInstanceId },
      select: { roomId: true },
    });
    if (ai?.roomId) {
      const stays = await this.prisma.stay.findMany({
        where: { roomId: ai.roomId, status: "active" },
        select: { id: true },
      });
      if (stays.length) {
        await this.prisma.conversation.updateMany({
          where: {
            hotelId,
            branchId,
            type: ConversationType.GUEST_AI,
            archiveStatus: ConversationArchiveStatus.ACTIVE,
            stayId: { in: stays.map((s) => s.id) },
          },
          data: {
            archiveStatus: ConversationArchiveStatus.RECYCLED,
            recycledAt: now,
          },
        });
      }
    }
  }

  /**
   * 灰显/退房：该客房 AI 相关任务与员工侧聊天进回收站或历史库。
   * 含 sourceAiInstanceId 直连任务，以及建单账号/显示名能对上、但历史上没挂实例 ID 的存量任务。
   */
  private async archiveRoomAiArtifacts(aiInstanceId: string, hotelId: string, branchId: string) {
    const now = new Date();
    const terminal = [TaskStatus.COMPLETED, TaskStatus.CLOSED];
    const summary = {
      recycled_conversations: 0,
      recycled_tasks: 0,
      completed_library_tasks: 0,
    };

    const ai = await this.prisma.aIInstance.findUnique({
      where: { id: aiInstanceId },
      select: { displayName: true },
    });
    const contactAccounts = await this.prisma.contact.findMany({
      where: { aiInstanceId, accountId: { not: null } },
      select: { accountId: true },
    });
    const accountIds = new Set(
      contactAccounts.map((row) => row.accountId).filter((id): id is string => Boolean(id)),
    );
    if (ai?.displayName) {
      const named = await this.prisma.account.findMany({
        where: {
          hotelId,
          branchId,
          role: AccountRole.AI,
          displayName: ai.displayName,
        },
        select: { id: true },
      });
      for (const row of named) accountIds.add(row.id);
    }

    const creatorTaskIds = new Set<string>();
    if (accountIds.size) {
      const events = await this.prisma.taskEvent.findMany({
        where: {
          hotelId,
          branchId,
          fromStatus: null,
          actorAccountId: { in: [...accountIds] },
        },
        select: { taskId: true },
      });
      for (const event of events) creatorTaskIds.add(event.taskId);
    }

    const taskOr: Array<{ sourceAiInstanceId: string } | { id: { in: string[] } }> = [
      { sourceAiInstanceId: aiInstanceId },
    ];
    if (creatorTaskIds.size) {
      taskOr.push({ id: { in: [...creatorTaskIds] } });
    }

    await this.prisma.$transaction(async (tx) => {
      const recycledConversations = await tx.conversation.updateMany({
        where: {
          hotelId,
          branchId,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
          OR: [
            { peerKey: { startsWith: `ai:${aiInstanceId}:` } },
            { peerKey: `ai:${aiInstanceId}` },
            { peerKey: `guest_ai:ai:${aiInstanceId}` },
            { peerKey: { startsWith: `guest_ai:ai:${aiInstanceId}:` } },
          ],
        },
        data: {
          archiveStatus: ConversationArchiveStatus.RECYCLED,
          recycledAt: now,
        },
      });
      summary.recycled_conversations = recycledConversations.count;

      // 该房住次下的对客会话一并进回收站
      const roomAi = await tx.aIInstance.findUnique({
        where: { id: aiInstanceId },
        select: { roomId: true },
      });
      if (roomAi?.roomId) {
        const stays = await tx.stay.findMany({
          where: { roomId: roomAi.roomId },
          select: { id: true },
        });
        if (stays.length) {
          const more = await tx.conversation.updateMany({
            where: {
              hotelId,
              branchId,
              type: ConversationType.GUEST_AI,
              archiveStatus: ConversationArchiveStatus.ACTIVE,
              stayId: { in: stays.map((s) => s.id) },
            },
            data: {
              archiveStatus: ConversationArchiveStatus.RECYCLED,
              recycledAt: now,
            },
          });
          summary.recycled_conversations += more.count;
        }
      }

      // 补挂来源实例，便于看板过滤与回收站归属
      await tx.task.updateMany({
        where: {
          hotelId,
          branchId,
          sourceAiInstanceId: null,
          id: { in: [...creatorTaskIds] },
        },
        data: { sourceAiInstanceId: aiInstanceId },
      });

      const recycledTasks = await tx.task.updateMany({
        where: {
          hotelId,
          branchId,
          archiveStatus: TaskArchiveStatus.ACTIVE,
          status: { notIn: terminal },
          OR: taskOr,
        },
        data: {
          sourceAiInstanceId: aiInstanceId,
          archiveStatus: TaskArchiveStatus.RECYCLED,
          recycledAt: now,
        },
      });
      summary.recycled_tasks = recycledTasks.count;

      const completedLibrary = await tx.task.updateMany({
        where: {
          hotelId,
          branchId,
          status: { in: terminal },
          archiveStatus: { in: [TaskArchiveStatus.ACTIVE, TaskArchiveStatus.RECYCLED] },
          OR: taskOr,
        },
        data: {
          sourceAiInstanceId: aiInstanceId,
          archiveStatus: TaskArchiveStatus.COMPLETED_LIBRARY,
          completedLibraryAt: now,
          recycledAt: null,
        },
      });
      summary.completed_library_tasks = completedLibrary.count;
    });

    return summary;
  }

  private async requireRoomAi(aiInstanceId: string) {
    const ai = await this.prisma.aIInstance.findUnique({ where: { id: aiInstanceId } });
    if (!ai || ai.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "AI 实例不存在");
    }
    if (ai.kind !== "room") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "仅客房 AI 支持开放/退房");
    }
    return ai;
  }

  private serializeStay(stay: {
    id: string;
    hotelId: string;
    branchId: string;
    roomId: string;
    status: string;
    checkInAt: Date;
    checkOutAt: Date | null;
  }) {
    return {
      stay_id: stay.id,
      hotel_id: stay.hotelId,
      branch_id: stay.branchId,
      room_id: stay.roomId,
      status: stay.status,
      check_in_at: stay.checkInAt.toISOString(),
      check_out_at: stay.checkOutAt?.toISOString() ?? null,
    };
  }

  private serializeBinding(b: {
    id: string;
    stayId: string;
    roomId: string;
    hotelId: string;
    branchId: string;
    guestAccountId: string;
    guestLabel: string | null;
    status: string;
    writeEnabled: boolean;
    boundAt: Date;
    unboundAt: Date | null;
    revokeReason: string | null;
  }) {
    return {
      binding_id: b.id,
      stay_id: b.stayId,
      room_id: b.roomId,
      hotel_id: b.hotelId,
      branch_id: b.branchId,
      guest_account_id: b.guestAccountId,
      guest_label: b.guestLabel,
      status: b.status,
      write_enabled: b.writeEnabled,
      bound_at: b.boundAt.toISOString(),
      unbound_at: b.unboundAt?.toISOString() ?? null,
      revoke_reason: b.revokeReason,
    };
  }
}
