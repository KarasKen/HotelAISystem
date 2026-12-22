import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { TokenUsageService, type TokenUsageQuery } from "./token-usage.service";

@Controller("v1/hotel/token-usage")
@UseGuards(AuthGuard)
export class TokenUsageController {
  constructor(private readonly usage: TokenUsageService) {}

  @Get()
  summary(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: TokenUsageQuery) {
    return this.usage.summary(principal, query);
  }

  @Get("ais")
  ais(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: TokenUsageQuery) {
    return this.usage.ais(principal, query);
  }

  @Get("branches")
  branches(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: TokenUsageQuery) {
    return this.usage.branches(principal, query);
  }

  @Get("records")
  records(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: TokenUsageQuery) {
    return this.usage.records(principal, query);
  }

  @Get("daily")
  daily(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: TokenUsageQuery) {
    return this.usage.daily(principal, query);
  }
}
