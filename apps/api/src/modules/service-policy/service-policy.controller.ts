import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { ServicePolicyService } from "./service-policy.service";

/** 老板 / 经理维护：服务类目、禁止类目、酒店规矩 */
@Controller("v1/service-policies")
@UseGuards(AuthGuard)
export class ServicePolicyController {
  constructor(private readonly policies: ServicePolicyService) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Query("branch_id") branchId?: string) {
    return this.policies.list(principal, branchId || null);
  }

  @Post()
  add(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { kind?: string; title?: string; note?: string; branch_id?: string | null },
  ) {
    return this.policies.add(principal, body ?? {});
  }

  @Delete(":id")
  remove(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.policies.remove(principal, id);
  }
}