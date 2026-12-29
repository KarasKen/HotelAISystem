import { Injectable, OnModuleInit } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  ErrorReasonCode,
  TaskAction,
  TaskArchiveStatus,
  TaskChannel,
  TaskPriority,
  TaskStatus,
} from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { IdempotencyRepository } from "../../common/persistence/idempotency.repository";
import { TaskEventWriter } from "../../common/persistence/task-event.writer";
import { withTransaction } from "../../common/persistence/transaction";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { TaskDraftService } from "../ai-orchestration/task-draft/task-draft.service";
import { ServiceCatalogService } from "../service-catalog/service-catalog.service";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class TaskService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly idempotency: IdempotencyRepository,
    private readonly events: TaskEventWriter,
    private readonly catalog: ServiceCatalogService,
    private readonly drafts: TaskDraftService,
  ) {}

  onModuleInit() {
    this.drafts.registerTaskCreator(async ({ actor, draft }) => {
      const provenance = await this.resolveAiProvenance(actor, draft.hotel_id, draft.branch_id);
      // 房间：优先用草稿里的；没有就用该 AI 自己绑定的房间（客房 AI 必有）
      const roomId = draft.room_id ?? provenance.roomId ?? null;
      const room = roomId
        ? await this.prisma.room.findUnique({
            where: { id: roomId },
            select: { roomNumber: true },
          })
        : null;
      const slots = {
        ...(draft.slots ?? {}),
        ...(provenance.displayName ? { source_ai_display: provenance.displayName } : {}),
        // 房间号以数据库为准，覆盖大模型可能随口填的 room_label
        ...(room?.roomNumber ? { room_label: room.roomNumber } : {}),
      };
      const created = await this.create(actor, {
        hotel_id: draft.hotel_id,
        branch_id: draft.branch_id,
        service_code: draft.service_code,
        slots,
        channel: TaskChannel.WEB,
        idempotency_key: draft.idempotency_key,
        conversation_id: draft.conversation_id,
        room_id: roomId,
        stay_id: draft.stay_id ?? null,
        initial_status: TaskStatus.PENDING_ACCEPT,
        source_ai_instance_id: provenance.aiInstanceId,
        source_ai_created_by_admin_id: provenance.createdByAdminId,
      });
      return { task_id: created.id };
    });
  }

  /** AI 账号建任务时补齐创建经理、AI 实例与登录名，供看板展示用户名 */
  private async resolveAiProvenance(
    actor: AuthPrincipal,
    hotelId: string,
    branchId: string,
  ): Promise<{
    aiInstanceId: string | null;
    createdByAdminId: string | null;
    displayName: string | null;
    roomId: string | null;
  }> {
    if (actor.role !== AccountRole.AI) {
      return { aiInstanceId: null, createdByAdminId: null, displayName: null, roomId: null };
    }
    const account = await this.prisma.account.findUnique({
      where: { id: actor.account_id },
      select: {
        createdByAdminId: true,
        displayName: true,
        branchId: true,
      },
    });
    const contact = await this.prisma.contact.findFirst({
      where: {
        hotelId,
        accountId: actor.account_id,
        aiInstanceId: { not: null },
      },
      select: { aiInstanceId: true },
    });
    let aiInstanceId = contact?.aiInstanceId ?? null;
    if (!aiInstanceId) {
      const instance = await this.prisma.aIInstance.findFirst({
        where: {
          hotelId,
          branchId: account?.branchId ?? branchId,
          displayName: account?.displayName,
          status: "active",
        },
        orderBy: { createdAt: "desc" },
      });
      aiInstanceId = instance?.id ?? null;
    }
    let createdByAdminId = account?.createdByAdminId ?? null;
    let roomId: string | null = null;
    if (aiInstanceId) {
      const instance = await this.prisma.aIInstance.findUnique({
        where: { id: aiInstanceId },
        select: { createdByAdminId: true, roomId: true },
      });
      createdByAdminId = createdByAdminId ?? instance?.createdByAdminId ?? null;
      roomId = instance?.roomId ?? null;
    }
    return {
      aiInstanceId,
      createdByAdminId,
      displayName: account?.displayName?.trim() || null,
      roomId,
    };
  }

  async create(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      service_code: string;
      slots?: Record<string, unknown>;
      channel: string;
      room_id?: string | null;
      stay_id?: string | null;
      conversation_id?: string;
      idempotency_key: string;
      initial_status?: string;
      source_ai_instance_id?: string | null;
      source_ai_created_by_admin_id?: string | null;
      priority?: string;
    },
  ) {
    const snapshot = await this.catalog.getPublishedSnapshot(
      input.hotel_id,
      input.service_code,
    );
    if (!snapshot) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Service not published");
    }

    const hotel = await this.prisma.hotel.findUnique({ where: { id: input.hotel_id } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");

    if (input.room_id) {
      const room = await this.prisma.room.findUnique({ where: { id: input.room_id } });
      if (!room || room.hotelId !== input.hotel_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Room hotel mismatch");
      }
    }

    let sourceAdminId: string | null = input.source_ai_created_by_admin_id ?? null;
    let sourceAiInstanceId: string | null = input.source_ai_instance_id ?? null;
    if (sourceAiInstanceId) {
      const ai = await this.prisma.aIInstance.findUnique({
        where: { id: sourceAiInstanceId },
      });
      if (!ai || ai.hotelId !== input.hotel_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "AI hotel mismatch");
      }
      sourceAdminId = sourceAdminId ?? ai.createdByAdminId;
    }

    const result = await this.idempotency.runOnce({
      hotelId: input.hotel_id,
      operation: "task_create",
      key: input.idempotency_key,
      execute: async (tx) => {
        const status = input.initial_status ?? TaskStatus.PENDING_ACCEPT;
        const task = await tx.task.create({
          data: {
            hotelOwnerId: hotel.hotelOwnerId,
            hotelId: input.hotel_id,
            branchId: input.branch_id,
            sourceAiCreatedByAdminId: sourceAdminId,
            sourceAiInstanceId: sourceAiInstanceId,
            serviceItemId: snapshot.service_item_id,
            serviceCode: input.service_code,
            status,
            channel: input.channel,
            priority: input.priority ?? TaskPriority.NORMAL,
            roomId: input.room_id ?? null,
            stayId: input.stay_id ?? null,
            departmentId: snapshot.department_id,
            configSnapshot: {
              ...snapshot.snapshot,
              slots: input.slots ?? {},
              conversation_id: input.conversation_id ?? null,
            } as Prisma.InputJsonValue,
            version: 1,
          },
        });
        await tx.taskEvent.create({
          data: {
            taskId: task.id,
            hotelOwnerId: hotel.hotelOwnerId,
            hotelId: input.hotel_id,
            branchId: input.branch_id,
            fromStatus: null,
            toStatus: status,
            action: TaskAction.CONFIRM,
            actorAccountId: actor.account_id,
            reasonText: "task_created",
          },
        });
        return this.toDto(task);
      },
      serialize: (value) => value as unknown as Prisma.InputJsonValue,
      deserialize: (body) => body as ReturnType<TaskService["toDto"]>,
    });

    return result.result;
  }

  async applyAction(
    actor: AuthPrincipal,
    input: {
      task_id: string;
      action: string;
      expected_version: number;
      reason_code?: string;
      reason_text?: string;
      assignee_id?: string;
      department_id?: string;
    },
  ) {
    const task = await this.prisma.task.findUnique({ where: { id: input.task_id } });
    if (!task) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Task not found");

    if (task.archiveStatus !== TaskArchiveStatus.ACTIVE) {
      throw new PersistenceError(
        ErrorReasonCode.INVALID_TASK_TRANSITION,
        "Archived or recycled tasks cannot be fulfilled",
      );
    }

    const view = this.policies.canViewTask(actor, {
      id: task.id,
      hotel_owner_id: task.hotelOwnerId,
      hotel_id: task.hotelId,
      branch_id: task.branchId,
      source_ai_created_by_admin_id: task.sourceAiCreatedByAdminId,
      assignee_id: task.assigneeId,
      department_id: task.departmentId,
    });
    if (!view.allowed) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, view.reason);
    }

    const next = this.resolveTransition(task.status, input.action, actor.role);
    const extra: Record<string, unknown> = {};
    if (input.action === TaskAction.ACCEPT) {
      extra.assigneeId = input.assignee_id ?? actor.account_id;
    }
    if (input.action === TaskAction.REASSIGN) {
      if (input.assignee_id) extra.assigneeId = input.assignee_id;
      if (input.department_id) extra.departmentId = input.department_id;
    }
    if (next === TaskStatus.COMPLETED || next === TaskStatus.CLOSED) {
      extra.archiveStatus = TaskArchiveStatus.COMPLETED_LIBRARY;
      extra.completedLibraryAt = new Date();
    }

    const result = await this.events.transitionStatus({
      taskId: task.id,
      hotelOwnerId: task.hotelOwnerId,
      hotelId: task.hotelId,
      branchId: task.branchId,
      expectedVersion: input.expected_version,
      fromStatus: task.status,
      toStatus: next,
      action: input.action,
      actorAccountId: actor.account_id,
      reasonCode: input.reason_code ?? null,
      reasonText: input.reason_text ?? null,
      extraTaskData: extra as Prisma.TaskUpdateManyMutationInput,
    });

    return { task: this.toDto(result.task), event_id: result.event.id };
  }

  private resolveTransition(current: string, action: string, role: string): string {
    const table: Record<string, Partial<Record<string, string>>> = {
      [TaskStatus.PENDING_CONFIRM]: {
        [TaskAction.CONFIRM]: TaskStatus.PENDING_ACCEPT,
        [TaskAction.CANCEL]: TaskStatus.CLOSED,
        [TaskAction.ESCALATE_MANUAL]: TaskStatus.MANUAL_HANDLE,
      },
      [TaskStatus.PENDING_ACCEPT]: {
        [TaskAction.ACCEPT]: TaskStatus.IN_SERVICE,
        [TaskAction.ESCALATE_MANUAL]: TaskStatus.MANUAL_HANDLE,
        [TaskAction.CANCEL]: TaskStatus.CLOSED,
        [TaskAction.REASSIGN]: TaskStatus.PENDING_ACCEPT,
      },
      [TaskStatus.IN_SERVICE]: {
        [TaskAction.COMPLETE]: TaskStatus.PENDING_REVIEW,
        [TaskAction.ESCALATE_MANUAL]: TaskStatus.MANUAL_HANDLE,
        [TaskAction.REASSIGN]: TaskStatus.IN_SERVICE,
        // No silent cancel while in service
      },
      [TaskStatus.MANUAL_HANDLE]: {
        [TaskAction.ACCEPT]: TaskStatus.IN_SERVICE,
        [TaskAction.COMPLETE]: TaskStatus.PENDING_REVIEW,
        [TaskAction.CLOSE]: TaskStatus.CLOSED,
      },
      [TaskStatus.PENDING_REVIEW]: {
        [TaskAction.RESOLVE_REVIEW]: TaskStatus.COMPLETED,
        [TaskAction.REOPEN]: TaskStatus.IN_SERVICE,
        [TaskAction.ESCALATE_MANUAL]: TaskStatus.MANUAL_HANDLE,
      },
      [TaskStatus.COMPLETED]: {
        [TaskAction.CLOSE]: TaskStatus.CLOSED,
      },
    };

    const next = table[current]?.[action];
    if (!next) {
      throw new PersistenceError(
        ErrorReasonCode.INVALID_TASK_TRANSITION,
        `Illegal transition ${current} + ${action}`,
        { role },
      );
    }
    if (
      (current === TaskStatus.COMPLETED || current === TaskStatus.CLOSED) &&
      action !== TaskAction.CLOSE &&
      action !== TaskAction.REOPEN
    ) {
      throw new PersistenceError(
        ErrorReasonCode.INVALID_TASK_TRANSITION,
        "Terminal task cannot mutate business fields directly",
      );
    }
    return next;
  }

  toDto(task: {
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
  }) {
    return {
      id: task.id,
      hotel_owner_id: task.hotelOwnerId,
      hotel_id: task.hotelId,
      branch_id: task.branchId,
      source_ai_created_by_admin_id: task.sourceAiCreatedByAdminId,
      source_ai_instance_id: task.sourceAiInstanceId,
      service_item_id: task.serviceItemId,
      service_code: task.serviceCode,
      status: task.status,
      channel: task.channel,
      priority: task.priority,
      room_id: task.roomId,
      stay_id: task.stayId,
      assignee_id: task.assigneeId,
      department_id: task.departmentId,
      config_snapshot: task.configSnapshot,
      archive_status: task.archiveStatus ?? TaskArchiveStatus.ACTIVE,
      recycled_at: task.recycledAt?.toISOString() ?? null,
      completed_library_at: task.completedLibraryAt?.toISOString() ?? null,
      version: task.version,
      created_at: task.createdAt.toISOString(),
      updated_at: task.updatedAt.toISOString(),
    };
  }
}
