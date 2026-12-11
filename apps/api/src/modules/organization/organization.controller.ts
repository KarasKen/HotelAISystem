import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { OrganizationService } from "./organization.service";

@Controller("v1/organization")
@UseGuards(AuthGuard)
export class OrganizationController {
  constructor(private readonly org: OrganizationService) {}

  @Post("hotel-owners")
  createHotelOwner(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      display_name: string;
      login_name: string;
      password: string;
      hotel_display_name: string;
    },
  ) {
    return this.org.createHotelOwner(principal, body);
  }

  @Get("hotel-profile")
  listHotelProfile(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.org.listHotelProfile(principal);
  }

  @Put("hotel-profile")
  updateHotelProfile(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id?: string;
      public_hotel_id?: string;
      display_name?: string;
      hotel_display_name?: string;
    },
  ) {
    return this.org.updateHotelProfile(principal, body);
  }

  @Post("branches")
  createBranch(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { hotel_id: string; display_name: string },
  ) {
    return this.org.createBranch(principal, body);
  }

  @Get("branches")
  listBranches(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId: string,
  ) {
    return this.org.listBranches(principal, hotelId);
  }

  @Post("accounts")
  createAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      display_name: string;
      login_name: string;
      password: string;
      role: string;
      hotel_id: string;
      branch_id?: string | null;
      branch_display_name?: string;
      department_id?: string | null;
    },
  ) {
    return this.org.createAccount(principal, body);
  }

  @Get("accounts")
  listAccounts(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId?: string,
    @Query("branch_id") branchId?: string,
    @Query("role") role?: string,
  ) {
    return this.org.listAccounts(principal, {
      hotel_id: hotelId,
      branch_id: branchId,
      role,
    });
  }

  @Get("accounts/:id")
  getAccount(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.org.getAccount(principal, id);
  }

  @Post("accounts/:id/disable")
  disableAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { reason?: string },
  ) {
    return this.org.disableAccount(principal, id, body?.reason);
  }
}
