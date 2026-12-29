import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { TaskQueryService } from "./query/task-query.service";
import { TaskService } from "./task.service";

@Controller("v1/tasks")
@UseGuards(AuthGuard)
export class TaskController {
  constructor(
    private readonly tasks: TaskService,
    private readonly query: TaskQueryService,
  ) {}

  @Post()
  create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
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
      priority?: string;
    },
  ) {
    return this.tasks.create(principal, body);
  }

  @Post(":id/actions")
  action(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body()
    body: {
      action: string;
      expected_version: number;
      reason_code?: string;
      reason_text?: string;
      assignee_id?: string;
      department_id?: string;
    },
  ) {
    return this.tasks.applyAction(principal, { task_id: id, ...body });
  }

  @Get()
  list(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: Record<string, string | undefined>,
  ) {
    return this.query.list(principal, {
      hotel_id: query.hotel_id,
      branch_id: query.branch_id,
      status: query.status,
      department_id: query.department_id,
      assignee_id: query.assignee_id,
      service_code: query.service_code,
      priority: query.priority,
      room_id: query.room_id,
      cursor: query.cursor,
      limit: query.limit ? Number(query.limit) : undefined,
    });
  }

  @Get(":id")
  get(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.query.get(principal, id);
  }

  @Get(":id/events")
  events(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.query.events(principal, id);
  }
}
