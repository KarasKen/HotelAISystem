import { Body, Controller, Get, Put, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import {
  BranchTimezoneService,
  type BranchTimezoneQuery,
  type BranchTimezoneUpdateBody,
} from "./branch-timezone.service";

@Controller("v1/hotel/timezone")
@UseGuards(AuthGuard)
export class BranchTimezoneController {
  constructor(private readonly timezones: BranchTimezoneService) {}

  @Get()
  read(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: BranchTimezoneQuery) {
    return this.timezones.read(principal, query);
  }

  @Put()
  update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: BranchTimezoneQuery,
    @Body() body: BranchTimezoneUpdateBody,
  ) {
    return this.timezones.update(principal, query, body ?? {});
  }
}
