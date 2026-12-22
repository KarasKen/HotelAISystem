import { Body, Controller, Get, Param, Put, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { TokenLimitService, type TokenLimitQuery, type TokenLimitUpdateBody } from "./token-limit.service";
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

@Controller("v1/hotel/token-limits")
@UseGuards(AuthGuard)
export class TokenLimitController {
  constructor(private readonly limits: TokenLimitService) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: TokenLimitQuery) {
    return this.limits.list(principal, query);
  }

  @Put(":kind")
  update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("kind") kind: string,
    @Query() query: TokenLimitQuery,
    @Body() body: TokenLimitUpdateBody,
  ) {
    return this.limits.update(principal, kind, query, body ?? {});
  }
}
