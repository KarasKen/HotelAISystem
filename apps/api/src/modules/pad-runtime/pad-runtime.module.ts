import { Module } from "@nestjs/common";
import { DeviceHealthModule } from "../device-health/device-health.module";

/** Pad runtime helpers — device health already covers heartbeat/status. */
@Module({
  imports: [DeviceHealthModule],
  exports: [DeviceHealthModule],
})
export class PadRuntimeModule {}
