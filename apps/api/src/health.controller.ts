import { Controller, Get } from "@nestjs/common";
import type { HealthResponse } from "@hotel/contracts";
import { CONTRACTS_PACKAGE } from "@hotel/contracts";
import { DOMAIN_PACKAGE } from "@hotel/domain";

@Controller("health")
export class HealthController {
  @Get()
  getHealth(): HealthResponse {
    return {
      status: "ok",
      service: `api+${CONTRACTS_PACKAGE}+${DOMAIN_PACKAGE}`,
      timestamp: new Date().toISOString(),
    };
  }
}
