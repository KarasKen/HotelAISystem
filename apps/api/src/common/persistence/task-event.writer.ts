import { Injectable } from "@nestjs/common";
import type { Prisma, Task, TaskEvent } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { bumpVersionOrThrow } from "./optimistic-lock";
import { withTransaction } from "./transaction";

export interface TaskStatusTransitionInput {
  taskId: string;
  hotelOwnerId: string;
  hotelId: string;
  branchId: string;
  expectedVersion: number;
  fromStatus: string | null;
  toStatus: string;
  action: string;
  actorAccountId?: string | null;
  reasonCode?: string | null;
  reasonText?: string | null;
  payload?: Prisma.InputJsonValue;
  extraTaskData?: Prisma.TaskUpdateManyMutationInput;
}

export interface TaskStatusTransitionResult {
  task: Task;
  event: TaskEvent;
}

/**
 * Task status update and TaskEvent append MUST share one DB transaction (C004).
 */
@Injectable()
export class TaskEventWriter {
  constructor(private readonly prisma: PrismaService) {}

  async transitionStatus(input: TaskStatusTransitionInput): Promise<TaskStatusTransitionResult> {
    return withTransaction(this.prisma, async (tx) => {
      await bumpVersionOrThrow({
        entity: "Task",
        id: input.taskId,
        expectedVersion: input.expectedVersion,
        data: {
          status: input.toStatus,
          ...(input.extraTaskData ?? {}),
        },
        updateMany: (args) => tx.task.updateMany(args),
      });

      const event = await tx.taskEvent.create({
        data: {
          taskId: input.taskId,
          hotelOwnerId: input.hotelOwnerId,
          hotelId: input.hotelId,
          branchId: input.branchId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          action: input.action,
          actorAccountId: input.actorAccountId ?? null,
          reasonCode: input.reasonCode ?? null,
          reasonText: input.reasonText ?? null,
          payload: input.payload ?? undefined,
        },
      });

      const task = await tx.task.findUniqueOrThrow({
        where: { id: input.taskId },
      });

      return { task, event };
    });
  }
}
