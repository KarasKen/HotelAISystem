import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { BillingService } from "./billing.service";
import { EntitlementService } from "./entitlement.service";

@Controller("v1/billing")
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly entitlement: EntitlementService,
  ) {}

  @Get("plans")
  plans() {
    return this.billing.plans();
  }

  @Get("status")
  @UseGuards(AuthGuard)
  status(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.billing.status(principal);
  }

  @Get("entitlement")
  @UseGuards(AuthGuard)
  entitlementView(@CurrentPrincipal() principal: AuthPrincipal) {
    if (!principal.hotel_owner_id) {
      return { allowed: true, reason: null, whitelisted: false };
    }
    return this.entitlement.viewForHotel(principal.hotel_owner_id, principal.hotel_id);
  }

  @Post("plan")
  @UseGuards(AuthGuard)
  choosePlan(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.billing.choosePlan(principal, body);
  }

  @Post("payment-methods")
  @UseGuards(AuthGuard)
  bind(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.billing.bindMethod(principal, body);
  }

  @Post("activate")
  @UseGuards(AuthGuard)
  activate(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.billing.activate(principal);
  }

  @Post("topup")
  @UseGuards(AuthGuard)
  topup(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.billing.topup(principal, body);
  }

  @Get("receipts")
  @UseGuards(AuthGuard)
  receipts(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.billing.receipts(principal);
  }

  @Post("webhooks/:provider")
  webhook() {
    return { ok: true, reserved: true };
  }
}
