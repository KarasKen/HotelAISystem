import { Body, Controller, Get, Put, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import {
  GuestMicIdleService,
  type GuestMicIdleQuery,
  type GuestMicIdleUpdateBody,
} from "./guest-mic.service";

@Controller("v1/hotel/guest-mic-idle")
@UseGuards(AuthGuard)
export class GuestMicIdleController {
  constructor(private readonly idle: GuestMicIdleService) {}

  @Get()
  read(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: GuestMicIdleQuery) {
    if (principal.role === "ai") return this.idle.readForRoomAi(principal);
    return this.idle.read(principal, query);
  }

  @Put()
  update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: GuestMicIdleQuery,
    @Body() body: GuestMicIdleUpdateBody,
  ) {
    return this.idle.update(principal, query, body ?? {});
  }
}
