import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AuditService } from "./audit.service";

@Controller("v1/audit-logs")
@UseGuards(AuthGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId?: string,
    @Query("branch_id") branchId?: string,
    @Query("action") action?: string,
    @Query("target_type") targetType?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.audit.query(principal, {
      hotel_id: hotelId,
      branch_id: branchId,
      action,
      target_type: targetType,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
