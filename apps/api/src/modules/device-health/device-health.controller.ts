import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { DeviceHealthService } from "./device-health.service";

@Controller("v1/devices")
export class DeviceHealthController {
  constructor(private readonly health: DeviceHealthService) {}

  @Post("heartbeat")
  heartbeat(
    @Body()
    body: {
      hotel_id: string;
      device_id: string;
      device_credential: string;
      app_version?: string;
    },
  ) {
    return this.health.heartbeat(body);
  }

  @Post(":id/credentials")
  @UseGuards(AuthGuard)
  issueCredential(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.health.issueCredential(principal, id);
  }

  @Get(":id/status")
  @UseGuards(AuthGuard)
  status(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.health.getStatus(principal, id);
  }

  @Get()
  @UseGuards(AuthGuard)
  list(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId: string,
    @Query("branch_id") branchId: string,
  ) {
    return this.health.listByBranch(principal, hotelId, branchId);
  }
}
