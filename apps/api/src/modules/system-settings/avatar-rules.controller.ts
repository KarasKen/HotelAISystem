import { Body, Controller, Get, Post, Put, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AvatarRulesService } from "./avatar-rules.service";

@Controller("v1/system/avatar-rules")
@UseGuards(AuthGuard)
export class AvatarRulesController {
  constructor(private readonly rules: AvatarRulesService) {}

  @Get()
  view(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.rules.view(principal);
  }

  @Put()
  update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      style_rule?: string;
      turnaround_rule?: string;
      canvas_width?: number;
      canvas_height?: number;
    },
  ) {
    return this.rules.update(principal, body ?? {});
  }

  @Post("reset")
  reset(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.rules.reset(principal);
  }
}
