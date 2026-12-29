import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AuditModule } from "../audit/audit.module";
import { DeviceOfflineJob } from "../../jobs/device-offline.job";
import { DeviceHealthController } from "./device-health.controller";
import { DeviceHealthService } from "./device-health.service";

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [DeviceHealthController],
  providers: [DeviceHealthService, DeviceOfflineJob],
  exports: [DeviceHealthService, DeviceOfflineJob],
})
export class DeviceHealthModule {}
