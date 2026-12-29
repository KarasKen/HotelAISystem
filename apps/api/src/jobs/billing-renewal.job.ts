import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { BillingService } from "../modules/billing/billing.service";

@Injectable()
export class BillingRenewalJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingRenewalJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly billing: BillingService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.billing.renewDue().catch((err) => this.logger.warn(`billing renew failed: ${String(err)}`));
    }, 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
