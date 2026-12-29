import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AiConfigService } from "./ai-config.service";

@Controller("v1/ai-config")
@UseGuards(AuthGuard)
export class AiConfigController {
  constructor(private readonly aiConfig: AiConfigService) {}

  @Post("instances")
  create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      display_name: string;
      persona_version_id?: string | null;
      knowledge_version_id?: string | null;
      skill_version_id?: string | null;
      customize?: Record<string, unknown>;
    },
  ) {
    return this.aiConfig.createAi(principal, body);
  }

  @Get("instances")
  list(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId?: string,
    @Query("branch_id") branchId?: string,
  ) {
    return this.aiConfig.listAi(principal, { hotel_id: hotelId, branch_id: branchId });
  }

  @Get("instances/:id/effective")
  effective(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.aiConfig.getEffectiveConfig(principal, id);
  }
}
