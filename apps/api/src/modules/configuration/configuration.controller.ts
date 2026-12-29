import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { ConfigurationService, type ConfigKind } from "./configuration.service";

@Controller("v1/config-versions")
@UseGuards(AuthGuard)
export class ConfigurationController {
  constructor(private readonly configs: ConfigurationService) {}

  @Post()
  createDraft(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: {
    hotel_owner_id: string;
    hotel_id: string;
    branch_id?: string | null;
    kind: ConfigKind;
    payload: Record<string, unknown>;
  }) {
    return this.configs.createDraft(principal, body);
  }

  @Post(":id/publish")
  publish(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.configs.publish(principal, id);
  }

  @Post(":id/disable")
  disable(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.configs.disable(principal, id);
  }

  @Post(":id/rollback")
  rollback(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.configs.rollback(principal, id);
  }

  @Get("published")
  getPublished(
    @Query("hotel_id") hotelId: string,
    @Query("kind") kind: ConfigKind,
  ) {
    return this.configs.getPublishedSnapshot(hotelId, kind);
  }
}
