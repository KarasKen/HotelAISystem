import { Module } from "@nestjs/common";
import { RoomDeviceController } from "./room-device.controller";
import { RoomDeviceService } from "./room-device.service";

@Module({
  controllers: [RoomDeviceController],
  providers: [RoomDeviceService],
  exports: [RoomDeviceService],
})
export class RoomDeviceModule {}
