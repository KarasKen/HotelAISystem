import { Body, Controller, Param, Post, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { OrchestrationService } from "./orchestration.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

@Controller("v1/ai")
@UseGuards(AuthGuard)
export class OrchestrationController {
  constructor(
    private readonly orchestration: OrchestrationService,
    private readonly drafts: TaskDraftService,
  ) {}

  @Post("turns")
  turn(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      text: string;
      conversation_id?: string;
      message_id?: string;
      prior_slots?: Record<string, unknown>;
      hotel_handoff_script?: string;
    },
  ) {
    return this.orchestration.handleTurn(principal, body);
  }

  @Post("drafts/:id/confirm")
  confirmDraft(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.drafts.confirm(principal, id);
  }

  @Post("drafts/:id/cancel")
  cancelDraft(@Param("id") id: string) {
    return this.drafts.cancel(id);
  }

  @Post("drafts/:id/slots")
  updateSlots(@Param("id") id: string, @Body() body: { slots: Record<string, unknown> }) {
    return this.drafts.updateSlots(id, body.slots);
  }
}
