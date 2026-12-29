import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { ServiceCatalogService, type ServiceRules } from "./service-catalog.service";

@Controller("v1/service-catalog")
export class ServiceCatalogController {
  constructor(private readonly catalog: ServiceCatalogService) {}

  @Post("items")
  @UseGuards(AuthGuard)
  upsert(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id?: string | null;
      code: string;
      display_name: string;
      department_id?: string | null;
      rules: ServiceRules;
    },
  ) {
    return this.catalog.upsertItem(principal, body);
  }

  @Post("items/:id/publish")
  @UseGuards(AuthGuard)
  publish(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.catalog.publish(principal, id);
  }

  @Post("items/:id/disable")
  @UseGuards(AuthGuard)
  disable(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.catalog.disable(principal, id);
  }

  @Get("published")
  listPublished(@Query("hotel_id") hotelId: string) {
    return this.catalog.listPublished(hotelId);
  }

  @Get("published/:code/snapshot")
  snapshot(@Query("hotel_id") hotelId: string, @Param("code") code: string) {
    return this.catalog.getPublishedSnapshot(hotelId, code);
  }

  @Post("validate-params")
  validateParams(
    @Body() body: { rules: ServiceRules; params: Record<string, unknown> },
  ) {
    return this.catalog.validateParamsAgainstItem(body.rules, body.params);
  }
}
