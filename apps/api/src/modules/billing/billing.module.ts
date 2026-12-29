import { Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { BillingRenewalJob } from "../../jobs/billing-renewal.job";
import { AdminBillingController } from "./admin-billing.controller";
import { AppReleaseController } from "./app-release.controller";
import { BillingController } from "./billing.controller";
import { BillingService } from "./billing.service";
import { EntitlementGuard } from "./entitlement.guard";
import { EntitlementService } from "./entitlement.service";

@Global()
@Module({
  controllers: [BillingController, AdminBillingController, AppReleaseController],
  providers: [
    BillingService,
    EntitlementService,
    BillingRenewalJob,
    { provide: APP_GUARD, useClass: EntitlementGuard },
  ],
  exports: [BillingService, EntitlementService],
})
export class BillingModule {}
