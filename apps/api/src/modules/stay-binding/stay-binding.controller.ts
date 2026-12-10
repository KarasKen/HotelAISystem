import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { StayBindingService } from "./stay-binding.service";

@Controller("v1/stays")
export class StayBindingController {
  constructor(private readonly stays: StayBindingService) {}

  @Post()
  @UseGuards(AuthGuard)
  create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      room_id: string;
      check_in_at?: string;
    },
  ) {
    return this.stays.createStay(principal, body);
  }

  @Post(":id/checkout")
  @UseGuards(AuthGuard)
  checkout(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.stays.checkout(principal, id);
  }

  @Post(":id/binding-codes")
  @UseGuards(AuthGuard)
  issueCode(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.stays.issueOneTimeCode(principal, id);
  }

  @Get(":id/bindings")
  @UseGuards(AuthGuard)
  listBindings(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.stays.listBindings(principal, id);
  }
}

@Controller("v1/guest-bindings")
export class GuestBindingController {
  constructor(private readonly stays: StayBindingService) {}

  @Post("consume")
  consume(@Body() body: { code: string; guest_label?: string }) {
    return this.stays.consumeOneTimeCode(body);
  }

  @Post(":id/revoke")
  @UseGuards(AuthGuard)
  revoke(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { reason?: string },
  ) {
    return this.stays.revokeBinding(principal, id, body.reason ?? "hotel_revoke");
  }

  @Post("self-unbind")
  selfUnbind(@Body() body: { restricted_token: string }) {
    return this.stays.selfUnbind(body.restricted_token);
  }
}
