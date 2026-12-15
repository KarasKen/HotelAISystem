import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { TaskService } from "../task.service";

@Injectable()
export class TaskQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly tasks: TaskService,
  ) {}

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
    const rows = await this.prisma.task.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: Math.min(query.limit ?? 50, 100),
      include: {
        branch: { select: { displayName: true } },
        room: { select: { roomNumber: true, displayName: true } },
        sourceAi: { select: { displayName: true } },
      },
      ...(query.cursor
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    return {
      items: rows.map((row) => this.projectList(actor, this.enrichDto(row))),
      next_cursor: rows.length ? rows[rows.length - 1]?.id ?? null : null,
    };
  }

  async get(actor: AuthPrincipal, id: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: {
        branch: { select: { displayName: true } },
        room: { select: { roomNumber: true, displayName: true } },
        sourceAi: { select: { displayName: true } },
      },
    });
    if (!task) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Task not found");
    this.assertView(actor, task);
    return this.projectDetail(actor, this.enrichDto(task));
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
    const where: Prisma.TaskWhereInput = {};
    if (this.policies.isPlatformAdmin(actor)) {
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      // AI 发布的任务：本分店全员可见（不按创建经理再隔离）
      where.branchId = actor.branch_id ?? undefined;
      if (query.branch_id && query.branch_id !== actor.branch_id) {
        where.id = "__none__";
      }
    } else if (actor.role === AccountRole.STAFF) {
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
    if (query.department_id && actor.role !== AccountRole.STAFF) {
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
    if (actor.role === AccountRole.STAFF) {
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
      version: number;
      createdAt: Date;
      updatedAt: Date;
      branch?: { displayName: string } | null;
      room?: { roomNumber: string; displayName: string } | null;
      sourceAi?: { displayName: string } | null;
    },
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
    return {
      ...base,
      branch_name: task.branch?.displayName ?? null,
      source_ai_name: task.sourceAi?.displayName ?? null,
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
