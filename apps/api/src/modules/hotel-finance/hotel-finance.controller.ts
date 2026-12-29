import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { HotelFinanceService } from "./hotel-finance.service";

@Controller("v1/hotel/finance")
@UseGuards(AuthGuard)
export class HotelFinanceController {
  constructor(private readonly finance: HotelFinanceService) {}

  @Get("summary")
  summary(@CurrentPrincipal() principal: AuthPrincipal, @Query("hotel_id") hotelId: string) {
    return this.finance.summary(principal, hotelId);
  }
}
