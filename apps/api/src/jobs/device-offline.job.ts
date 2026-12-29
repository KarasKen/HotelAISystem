import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { DeviceHealthService } from "../modules/device-health/device-health.service";

@Injectable()
export class DeviceOfflineJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeviceOfflineJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly health: DeviceHealthService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.health.scanOffline().catch((err) => {
        this.logger.warn(`device offline scan failed: ${String(err)}`);
      });
    }, 30_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
}
