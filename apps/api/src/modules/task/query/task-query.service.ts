import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AiKind, ErrorReasonCode, TaskArchiveStatus, TaskStatus } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { TaskService } from "../task.service";
import { TranslateService } from "../../translate/translate.service";

@Injectable()
export class TaskQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly tasks: TaskService,
    private readonly translate: TranslateService,
  ) {}

  /** 任务摘要按看的人的界面语言显示；原文仍留在库里 */
  private async localizeSummaries<T extends { summary?: string | null }>(
    actor: AuthPrincipal,
    items: T[],
  ): Promise<T[]> {
    const summaries = items.map((item) => item.summary ?? "");
    const translated = await this.translate.many(summaries, this.translate.usageFor(actor));
    return items.map((item, i) => (item.summary ? { ...item, summary: translated[i] ?? item.summary } : item));
  }

  async list(
    actor: AuthPrincipal,
    query: {
      hotel_id?: string;
      branch_id?: string;
      status?: string;
      department_id?: string;
      assignee_id?: string;
      service_code?: string;
      priority?: string;
      room_id?: string;
      cursor?: string;
      limit?: number;
    },
  ) {
    const where = this.scopeWhere(actor, query);
    // 已退房/灰显客房 AI：把仍挂在活跃看板的存量任务扫进回收站（含未挂 sourceAiInstanceId 的）
    await this.recycleClosedRoomAiLeftovers(actor, query);
    const rows = await this.prisma.task.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: Math.min(query.limit ?? 50, 100),
      include: {
        branch: { select: { displayName: true } },
        room: { select: { roomNumber: true, displayName: true } },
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
      ...(query.cursor
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    const creatorNames = await this.resolveCreatorUsernames(rows);
    const items = rows.map((row) =>
      this.projectList(actor, this.enrichDto(row, creatorNames.get(row.id) ?? null)),
    );
    return {
      items: await this.localizeSummaries(actor, items),
      next_cursor: rows.length ? rows[rows.length - 1]?.id ?? null : null,
    };
  }

  async get(actor: AuthPrincipal, id: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: {
        branch: { select: { displayName: true } },
        room: { select: { roomNumber: true, displayName: true } },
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
    });
    if (!task) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Task not found");
    this.assertView(actor, task);
    const creatorNames = await this.resolveCreatorUsernames([task]);
    const detail = this.projectDetail(actor, this.enrichDto(task, creatorNames.get(task.id) ?? null));
    const [localized] = await this.localizeSummaries(actor, [detail]);
    return localized ?? detail;
  }

  async events(actor: AuthPrincipal, taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Task not found");
    this.assertView(actor, task);
    const rows = await this.prisma.taskEvent.findMany({
      where: { taskId },
      orderBy: { createdAt: "asc" },
    });
    return {
      items: rows.map((e) => ({
        id: e.id,
        from_status: e.fromStatus,
        to_status: e.toStatus,
        action: e.action,
        actor_account_id: e.actorAccountId,
        reason_code: e.reasonCode,
        reason_text: e.reasonText,
        created_at: e.createdAt.toISOString(),
      })),
    };
  }

  private scopeWhere(
    actor: AuthPrincipal,
    query: {
      hotel_id?: string;
      branch_id?: string;
      status?: string;
      department_id?: string;
      assignee_id?: string;
      service_code?: string;
      priority?: string;
      room_id?: string;
    },
  ): Prisma.TaskWhereInput {
    const where: Prisma.TaskWhereInput = {
      // 活跃看板默认不含回收站 / 已完成库 / 已清空
      archiveStatus: TaskArchiveStatus.ACTIVE,
      // 灰显（未开放）客房 AI 的任务视同退房后，不进活跃看板
      NOT: {
        sourceAi: { is: { kind: "room", serviceOpen: false } },
      },
    };
    if (this.policies.isPlatformAdmin(actor)) {
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.HOTEL_VP) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      where.hotelId = actor.hotel_id ?? undefined;
      const ids = actor.managed_branch_ids ?? [];
      if (query.branch_id) {
        where.branchId =
          ids.includes(query.branch_id) ? query.branch_id : "__none__";
      } else {
        where.branchId = { in: ids.length > 0 ? ids : ["__none__"] };
      }
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      // AI 发布的任务：本分店全员可见（不按创建经理再隔离）
      where.branchId = actor.branch_id ?? undefined;
      if (query.branch_id && query.branch_id !== actor.branch_id) {
        where.id = "__none__";
      }
    } else if (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) {
      // 本分店任务全员可见，便于接单履约
      where.branchId = actor.branch_id ?? undefined;
    } else if (actor.role === AccountRole.AI) {
      where.branchId = actor.branch_id ?? undefined;
      where.hotelId = actor.hotel_id ?? undefined;
    } else if (actor.role === AccountRole.GUEST) {
      where.branchId = actor.branch_id ?? undefined;
      // Guest sees own stay tasks via stay filter when provided
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot list tasks");
    }

    if (query.status) where.status = query.status;
    if (
      query.department_id &&
      actor.role !== AccountRole.STAFF &&
      actor.role !== AccountRole.FRONT_DESK
    ) {
      where.departmentId = query.department_id;
    }
    if (query.assignee_id) where.assigneeId = query.assignee_id;
    if (query.service_code) where.serviceCode = query.service_code;
    if (query.priority) where.priority = query.priority;
    if (query.room_id) where.roomId = query.room_id;
    return where;
  }

  private assertView(
    actor: AuthPrincipal,
    task: {
      id: string;
      hotelOwnerId: string;
      hotelId: string;
      branchId: string;
      sourceAiCreatedByAdminId: string | null;
      assigneeId: string | null;
      departmentId: string | null;
    },
  ) {
    if (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) {
      const decision = this.policies.canViewTaskForStaff(
        actor,
        {
          id: task.id,
          hotel_owner_id: task.hotelOwnerId,
          hotel_id: task.hotelId,
          branch_id: task.branchId,
          source_ai_created_by_admin_id: task.sourceAiCreatedByAdminId,
          assignee_id: task.assigneeId,
          department_id: task.departmentId,
        },
        null,
      );
      if (decision.allowed) return;
      if (task.assigneeId === actor.account_id) return;
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
    }
    const decision = this.policies.canViewTask(actor, {
      id: task.id,
      hotel_owner_id: task.hotelOwnerId,
      hotel_id: task.hotelId,
      branch_id: task.branchId,
      source_ai_created_by_admin_id: task.sourceAiCreatedByAdminId,
      assignee_id: task.assigneeId,
      department_id: task.departmentId,
    });
    if (!decision.allowed) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
    }
  }

  /** 灰显客房 AI 的活跃任务（含历史未挂实例 ID）扫入回收站 */
  private async recycleClosedRoomAiLeftovers(
    actor: AuthPrincipal,
    query: { hotel_id?: string; branch_id?: string },
  ) {
    if (!actor.hotel_owner_id) return;
    const closed = await this.prisma.aIInstance.findMany({
      where: {
        hotelOwnerId: actor.hotel_owner_id,
        hotelId: actor.hotel_id ?? query.hotel_id ?? undefined,
        ...(query.branch_id || actor.branch_id
          ? { branchId: query.branch_id ?? actor.branch_id ?? undefined }
          : {}),
        kind: AiKind.ROOM,
        serviceOpen: false,
        status: "active",
      },
      select: {
        id: true,
        hotelId: true,
        branchId: true,
        displayName: true,
        contacts: {
          where: { accountId: { not: null } },
          select: { accountId: true },
        },
      },
      take: 100,
    });
    if (!closed.length) return;

    const now = new Date();
    const terminal = [TaskStatus.COMPLETED, TaskStatus.CLOSED];
    for (const ai of closed) {
      const accountIds = new Set(
        ai.contacts.map((row) => row.accountId).filter((id): id is string => Boolean(id)),
      );
      const named = await this.prisma.account.findMany({
        where: {
          hotelId: ai.hotelId,
          branchId: ai.branchId,
          role: AccountRole.AI,
          displayName: ai.displayName,
        },
        select: { id: true },
      });
      for (const row of named) accountIds.add(row.id);

      const creatorTaskIds = new Set<string>();
      if (accountIds.size) {
        const events = await this.prisma.taskEvent.findMany({
          where: {
            hotelId: ai.hotelId,
            branchId: ai.branchId,
            fromStatus: null,
            actorAccountId: { in: [...accountIds] },
          },
          select: { taskId: true },
        });
        for (const event of events) creatorTaskIds.add(event.taskId);
      }

      const taskOr: Array<{ sourceAiInstanceId: string } | { id: { in: string[] } }> = [
        { sourceAiInstanceId: ai.id },
      ];
      if (creatorTaskIds.size) taskOr.push({ id: { in: [...creatorTaskIds] } });

      if (creatorTaskIds.size) {
        await this.prisma.task.updateMany({
          where: {
            hotelId: ai.hotelId,
            branchId: ai.branchId,
            sourceAiInstanceId: null,
            id: { in: [...creatorTaskIds] },
          },
          data: { sourceAiInstanceId: ai.id },
        });
      }

      await this.prisma.task.updateMany({
        where: {
          hotelId: ai.hotelId,
          branchId: ai.branchId,
          archiveStatus: TaskArchiveStatus.ACTIVE,
          status: { notIn: terminal },
          OR: taskOr,
        },
        data: {
          sourceAiInstanceId: ai.id,
          archiveStatus: TaskArchiveStatus.RECYCLED,
          recycledAt: now,
        },
      });
      await this.prisma.task.updateMany({
        where: {
          hotelId: ai.hotelId,
          branchId: ai.branchId,
          status: { in: terminal },
          archiveStatus: { in: [TaskArchiveStatus.ACTIVE, TaskArchiveStatus.RECYCLED] },
          OR: taskOr,
        },
        data: {
          sourceAiInstanceId: ai.id,
          archiveStatus: TaskArchiveStatus.COMPLETED_LIBRARY,
          completedLibraryAt: now,
          recycledAt: null,
        },
      });
    }
  }

  /**
   * 存量任务可能缺 sourceAiInstanceId：用建单事件里的 AI 账号补显示名。
   */
  private async resolveCreatorUsernames(
    tasks: Array<{ id: string; sourceAiInstanceId: string | null; configSnapshot: Prisma.JsonValue | null }>,
  ): Promise<Map<string, string>> {
    const need = tasks.filter((task) => {
      if (task.sourceAiInstanceId) return false;
      const slots = this.readSlots(task.configSnapshot);
      return !this.asTrimmedString(slots.source_ai_display);
    });
    const map = new Map<string, string>();
    if (!need.length) return map;

    const events = await this.prisma.taskEvent.findMany({
      where: {
        taskId: { in: need.map((task) => task.id) },
        fromStatus: null,
        actorAccountId: { not: null },
      },
      select: { taskId: true, actorAccountId: true },
      orderBy: { createdAt: "asc" },
    });
    const byTask = new Map<string, string>();
    for (const event of events) {
      if (!event.actorAccountId || byTask.has(event.taskId)) continue;
      byTask.set(event.taskId, event.actorAccountId);
    }
    const accountIds = [...new Set(byTask.values())];
    if (!accountIds.length) return map;

    const accounts = await this.prisma.account.findMany({
      where: { id: { in: accountIds } },
      select: { id: true, displayName: true },
    });
    const accountById = new Map(accounts.map((account) => [account.id, account]));
    for (const [taskId, accountId] of byTask) {
      const account = accountById.get(accountId);
      const name = this.asTrimmedString(account?.displayName);
      if (name) map.set(taskId, name);
    }
    return map;
  }

  private enrichDto(
    task: {
      id: string;
      hotelOwnerId: string;
      hotelId: string;
      branchId: string;
      sourceAiCreatedByAdminId: string | null;
      sourceAiInstanceId: string | null;
      serviceItemId: string;
      serviceCode: string;
      status: string;
      channel: string;
      priority: string;
      roomId: string | null;
      stayId: string | null;
      assigneeId: string | null;
      departmentId: string | null;
      configSnapshot: Prisma.JsonValue | null;
      archiveStatus?: string;
      recycledAt?: Date | null;
      completedLibraryAt?: Date | null;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      branch?: { displayName: string } | null;
      room?: { roomNumber: string; displayName: string } | null;
      sourceAi?: {
        displayName: string;
        avatarId?: string | null;
        contacts?: Array<{
          account: { displayName: string } | null;
        }>;
      } | null;
    },
    creatorFallback: string | null = null,
  ) {
    const base = this.tasks.toDto(task);
    const slots = this.readSlots(task.configSnapshot);
    const summary =
      this.asTrimmedString(slots.summary) ||
      this.asTrimmedString(slots.guest_text) ||
      null;
    const roomNumber =
      task.room?.roomNumber ||
      this.asTrimmedString(slots.room_label) ||
      task.room?.displayName ||
      null;
    const linkedAccount = task.sourceAi?.contacts?.[0]?.account;
    // 看板左侧显示「显示名」，不用登录账户名
    const sourceAiName =
      this.asTrimmedString(linkedAccount?.displayName) ||
      this.asTrimmedString(task.sourceAi?.displayName) ||
      this.asTrimmedString(slots.source_ai_display) ||
      this.asTrimmedString(creatorFallback) ||
      null;
    return {
      ...base,
      branch_name: task.branch?.displayName ?? null,
      source_ai_name: sourceAiName,
      source_ai_avatar_id: task.sourceAi?.avatarId ?? null,
      room_number: roomNumber,
      summary,
    };
  }

  private readSlots(snapshot: Prisma.JsonValue | null): Record<string, unknown> {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return {};
    const slots = (snapshot as Record<string, unknown>).slots;
    if (!slots || typeof slots !== "object" || Array.isArray(slots)) return {};
    return slots as Record<string, unknown>;
  }

  private asTrimmedString(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const text = value.trim();
    return text || null;
  }

  private projectList(
    actor: AuthPrincipal,
    task: ReturnType<TaskQueryService["enrichDto"]>,
  ) {
    const base = { ...task };
    if (actor.role !== AccountRole.HOTEL_OWNER) {
      // Strip sensitive commercial fields if ever present in snapshot
      if (base.config_snapshot && typeof base.config_snapshot === "object" && !Array.isArray(base.config_snapshot)) {
        const snap = { ...(base.config_snapshot as Record<string, unknown>) };
        delete snap.points_balance;
        delete snap.money_balance;
        base.config_snapshot = snap as typeof base.config_snapshot;
      }
    }
    return base;
  }

  private projectDetail(actor: AuthPrincipal, task: ReturnType<TaskQueryService["enrichDto"]>) {
    return this.projectList(actor, task);
  }
}
