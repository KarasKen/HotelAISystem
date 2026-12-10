import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AssignmentService } from "./assignment.service";

@Controller("v1/assignment")
@UseGuards(AuthGuard)
export class AssignmentController {
  constructor(private readonly assignment: AssignmentService) {}

  @Get("queue")
  queue(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("department_id") departmentId?: string,
  ) {
    return this.assignment.queue(principal, departmentId);
  }

  @Post("tasks/:id/accept")
  accept(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { expected_version: number },
  ) {
    return this.assignment.accept(principal, id, body.expected_version);
  }

  @Post("tasks/:id/reassign")
  reassign(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body()
    body: {
      expected_version: number;
      assignee_id?: string;
      department_id?: string;
      reason?: string;
    },
  ) {
    return this.assignment.reassign(principal, { task_id: id, ...body });
  }
}
