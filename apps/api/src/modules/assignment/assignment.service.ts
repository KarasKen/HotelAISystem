import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AccountStatus, ErrorReasonCode, TaskAction, TaskStatus } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { TaskQueryService } from "../task/query/task-query.service";
import { TaskService } from "../task/task.service";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class AssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TaskService,
    private readonly query: TaskQueryService,
    private readonly audit: AuditService,
  ) {}

  async queue(actor: AuthPrincipal, departmentId?: string) {
    return this.query.list(actor, {
      branch_id: actor.branch_id ?? undefined,
      status: TaskStatus.PENDING_ACCEPT,
      department_id: departmentId,
    });
  }

  async accept(actor: AuthPrincipal, taskId: string, expectedVersion: number) {
    if (actor.role === AccountRole.STAFF) {
      const account = await this.prisma.account.findUnique({ where: { id: actor.account_id } });
      if (!account || account.status !== AccountStatus.ACTIVE) {
        throw new PersistenceError(ErrorReasonCode.ACCOUNT_DISABLED, "Staff disabled");
      }
    }
    return this.tasks.applyAction(actor, {
      task_id: taskId,
      action: TaskAction.ACCEPT,
      expected_version: expectedVersion,
      assignee_id: actor.account_id,
    });
  }

  async reassign(
    actor: AuthPrincipal,
    input: {
      task_id: string;
      expected_version: number;
      assignee_id?: string;
      department_id?: string;
      reason?: string;
    },
  ) {
    const before = await this.query.get(actor, input.task_id);
    const result = await this.tasks.applyAction(actor, {
      task_id: input.task_id,
      action: TaskAction.REASSIGN,
      expected_version: input.expected_version,
      assignee_id: input.assignee_id,
      department_id: input.department_id,
      reason_text: input.reason,
    });
    await this.audit.append({
      actor,
      hotelId: before.hotel_id,
      branchId: before.branch_id,
      action: AuditActions.TASK_MANUAL_INTERVENTION,
      targetType: "Task",
      targetId: input.task_id,
      reason: input.reason,
      beforeSummary: {
        assignee_id: before.assignee_id,
        department_id: before.department_id,
      },
      afterSummary: {
        assignee_id: result.task.assignee_id,
        department_id: result.task.department_id,
      },
    });
    return result;
  }
}
