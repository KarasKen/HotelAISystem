import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ConversationArchiveStatus,
  ErrorReasonCode,
  RECYCLE_BIN_RETENTION_DAYS,
  TaskArchiveStatus,
} from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { PrismaService } from "../../prisma/prisma.service";

const HUMAN_HOTEL_ROLES = [
  AccountRole.HOTEL_OWNER,
  AccountRole.HOTEL_VP,
  AccountRole.BRANCH_ADMIN,
  AccountRole.STAFF,
  AccountRole.FRONT_DESK,
] as const;

@Injectable()
export class ArchiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  async listRecycleBin(
    actor: AuthPrincipal,
    query: {
      hotel_id?: string;
      branch_id?: string;
      room_id?: string;
      stay_id?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertHotelHuman(actor);
    const limit = Math.min(query.limit ?? 50, 100);
    const scope = this.scopeWhere(actor, query);

    const conversations = await this.prisma.conversation.findMany({
      where: {
        ...scope,
        archiveStatus: ConversationArchiveStatus.RECYCLED,
        ...(query.stay_id ? { stayId: query.stay_id } : {}),
      },
      include: {
        messages: { orderBy: { createdAt: "desc" }, take: 3 },
        stay: {
          select: {
            id: true,
            roomId: true,
            checkOutAt: true,
            room: { select: { roomNumber: true } },
          },
        },
        branch: { select: { displayName: true } },
      },
      orderBy: [{ recycledAt: "desc" }, { updatedAt: "desc" }],
      take: limit,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const tasks = await this.prisma.task.findMany({
      where: {
        ...scope,
        archiveStatus: TaskArchiveStatus.RECYCLED,
        ...(query.stay_id ? { stayId: query.stay_id } : {}),
        ...(query.room_id ? { roomId: query.room_id } : {}),
      },
      include: {
        room: { select: { roomNumber: true, displayName: true } },
        branch: { select: { displayName: true } },
        sourceAi: {
          select: {
            displayName: true,
            avatarId: true,
            contacts: {
              where: { accountId: { not: null } },
              take: 1,
              select: {
                account: { select: { displayName: true } },
              },
            },
          },
        },
      },
      orderBy: [{ recycledAt: "desc" }, { updatedAt: "desc" }],
      take: limit,
    });

    return {
      retention_days: RECYCLE_BIN_RETENTION_DAYS,
      conversations: conversations.map((row) => ({
        id: row.id,
        type: row.type,
        hotel_id: row.hotelId,
        branch_id: row.branchId,
        branch_name: row.branch.displayName,
        stay_id: row.stayId,
        room_id: row.stay?.roomId ?? null,
        room_number: row.stay?.room?.roomNumber ?? null,
        recycled_at: row.recycledAt?.toISOString() ?? null,
        last_message_at: row.lastMessageAt?.toISOString() ?? null,
        preview: row.messages.map((message) => ({
          id: message.id,
          sender_type: message.senderType,
          body: message.body,
          created_at: message.createdAt.toISOString(),
        })),
      })),
      tasks: tasks.map((task) => this.taskCard(task)),
      next_cursor: conversations.length ? conversations[conversations.length - 1]?.id ?? null : null,
    };
  }

  async getRecycledConversation(actor: AuthPrincipal, conversationId: string) {
    this.assertHotelHuman(actor);
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        messages: { orderBy: { createdAt: "asc" }, take: 500 },
        stay: { select: { id: true, roomId: true, checkOutAt: true } },
        branch: { select: { displayName: true } },
      },
    });
    if (!conversation || conversation.archiveStatus !== ConversationArchiveStatus.RECYCLED) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Recycled conversation not found");
    }
    this.assertBranchReadable(actor, conversation.hotelOwnerId, conversation.hotelId, conversation.branchId);

    return {
      id: conversation.id,
      type: conversation.type,
      hotel_id: conversation.hotelId,
      branch_id: conversation.branchId,
      branch_name: conversation.branch.displayName,
      stay_id: conversation.stayId,
      room_id: conversation.stay?.roomId ?? null,
      recycled_at: conversation.recycledAt?.toISOString() ?? null,
      messages: conversation.messages.map((message) => ({
        id: message.id,
        sender_type: message.senderType,
        body: message.body,
        created_at: message.createdAt.toISOString(),
      })),
    };
  }

  async listCompletedLibrary(
    actor: AuthPrincipal,
    query: {
      hotel_id?: string;
      branch_id?: string;
      room_id?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    this.assertHotelHuman(actor);
    const limit = Math.min(query.limit ?? 50, 100);
    const where: Prisma.TaskWhereInput = {
      ...this.scopeWhere(actor, query),
      archiveStatus: TaskArchiveStatus.COMPLETED_LIBRARY,
      ...(query.room_id ? { roomId: query.room_id } : {}),
    };

    if (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) {
      const cutoff = new Date(Date.now() - RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      where.completedLibraryAt = { gte: cutoff };
    }

    const rows = await this.prisma.task.findMany({
      where,
      include: {
        room: { select: { roomNumber: true, displayName: true } },
        branch: { select: { displayName: true } },
        sourceAi: {
          select: {
            displayName: true,
            avatarId: true,
            contacts: {
              where: { accountId: { not: null } },
              take: 1,
              select: {
                account: { select: { displayName: true } },
              },
            },
          },
        },
      },
      orderBy: [{ completedLibraryAt: "desc" }, { updatedAt: "desc" }],
      take: limit,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    return {
      items: rows.map((task) => this.taskCard(task)),
      next_cursor: rows.length ? rows[rows.length - 1]?.id ?? null : null,
      can_purge: actor.role === AccountRole.HOTEL_OWNER,
    };
  }

  async purgeCompletedLibrary(
    actor: AuthPrincipal,
    input: { task_ids?: string[]; hotel_id?: string; branch_id?: string },
  ) {
    if (actor.role !== AccountRole.HOTEL_OWNER && !this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Only hotel owner can purge completed library");
    }

    const where: Prisma.TaskWhereInput = {
      archiveStatus: TaskArchiveStatus.COMPLETED_LIBRARY,
      hotelOwnerId: actor.hotel_owner_id ?? undefined,
    };
    if (input.task_ids?.length) {
      where.id = { in: input.task_ids };
    }
    if (input.hotel_id) where.hotelId = input.hotel_id;
    if (input.branch_id) where.branchId = input.branch_id;

    const now = new Date();
    const result = await this.prisma.task.updateMany({
      where,
      data: {
        archiveStatus: TaskArchiveStatus.PURGED,
        configSnapshot: { purged: true, purged_at: now.toISOString() },
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: actor.hotel_owner_id,
      hotelId: input.hotel_id ?? actor.hotel_id,
      branchId: input.branch_id ?? actor.branch_id,
      action: AuditActions.COMPLETED_LIBRARY_PURGE,
      targetType: "task_archive",
      targetId: input.hotel_id ?? actor.hotel_id ?? "hotel",
      afterSummary: { purged_count: result.count, task_ids: input.task_ids ?? null },
    });

    return { purged_count: result.count };
  }

  private assertHotelHuman(actor: AuthPrincipal) {
    if (!(HUMAN_HOTEL_ROLES as readonly string[]).includes(actor.role)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Archive view is for hotel humans only");
    }
  }

  private scopeWhere(
    actor: AuthPrincipal,
    query: { hotel_id?: string; branch_id?: string },
  ): Prisma.ConversationWhereInput & Prisma.TaskWhereInput {
    if (this.policies.isPlatformAdmin(actor)) {
      return {
        ...(query.hotel_id ? { hotelId: query.hotel_id } : {}),
        ...(query.branch_id ? { branchId: query.branch_id } : {}),
      };
    }
    if (actor.role === AccountRole.HOTEL_OWNER) {
      return {
        hotelOwnerId: actor.hotel_owner_id ?? undefined,
        ...(query.hotel_id ? { hotelId: query.hotel_id } : {}),
        ...(query.branch_id ? { branchId: query.branch_id } : {}),
      };
    }
    if (actor.role === AccountRole.HOTEL_VP) {
      const ids = actor.managed_branch_ids ?? [];
      if (query.branch_id && !ids.includes(query.branch_id)) {
        return { hotelId: actor.hotel_id ?? undefined, branchId: "__none__" };
      }
      return {
        hotelOwnerId: actor.hotel_owner_id ?? undefined,
        hotelId: actor.hotel_id ?? undefined,
        branchId: query.branch_id ?? { in: ids.length > 0 ? ids : ["__none__"] },
      };
    }
    return {
      hotelId: actor.hotel_id ?? undefined,
      branchId: actor.branch_id ?? undefined,
    };
  }

  private assertBranchReadable(
    actor: AuthPrincipal,
    hotelOwnerId: string,
    hotelId: string,
    branchId: string,
  ) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER && actor.hotel_owner_id === hotelOwnerId) return;
    if (
      actor.role === AccountRole.HOTEL_VP &&
      actor.hotel_owner_id === hotelOwnerId &&
      actor.hotel_id === hotelId &&
      (actor.managed_branch_ids ?? []).includes(branchId)
    ) {
      return;
    }
    if (actor.hotel_id === hotelId && actor.branch_id === branchId) return;
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Outside branch visibility");
  }

  private taskCard(task: {
    id: string;
    hotelId: string;
    branchId: string;
    serviceCode: string;
    status: string;
    priority: string;
    roomId: string | null;
    stayId: string | null;
    archiveStatus: string;
    recycledAt: Date | null;
    completedLibraryAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    configSnapshot: Prisma.JsonValue | null;
    room?: { roomNumber: string; displayName: string } | null;
    branch?: { displayName: string } | null;
    sourceAi?: {
      displayName: string;
      avatarId?: string | null;
      contacts?: Array<{
        account: { displayName: string } | null;
      }>;
    } | null;
  }) {
    const slots =
      task.configSnapshot &&
      typeof task.configSnapshot === "object" &&
      !Array.isArray(task.configSnapshot)
        ? ((task.configSnapshot as Record<string, unknown>).slots as Record<string, unknown> | undefined)
        : undefined;
    const summary =
      (typeof slots?.summary === "string" && slots.summary.trim()) ||
      (typeof slots?.guest_text === "string" && slots.guest_text.trim()) ||
      null;
    const linkedAccount = task.sourceAi?.contacts?.[0]?.account;
    const slotDisplay =
      typeof slots?.source_ai_display === "string" ? slots.source_ai_display.trim() : "";
    const sourceAiName =
      linkedAccount?.displayName?.trim() ||
      task.sourceAi?.displayName?.trim() ||
      slotDisplay ||
      null;
    return {
      id: task.id,
      hotel_id: task.hotelId,
      branch_id: task.branchId,
      branch_name: task.branch?.displayName ?? null,
      service_code: task.serviceCode,
      status: task.status,
      priority: task.priority,
      room_id: task.roomId,
      room_number: task.room?.roomNumber ?? task.room?.displayName ?? null,
      stay_id: task.stayId,
      source_ai_name: sourceAiName,
      source_ai_avatar_id: task.sourceAi?.avatarId ?? null,
      summary,
      archive_status: task.archiveStatus,
      recycled_at: task.recycledAt?.toISOString() ?? null,
      completed_library_at: task.completedLibraryAt?.toISOString() ?? null,
      created_at: task.createdAt.toISOString(),
      updated_at: task.updatedAt.toISOString(),
    };
  }
}
