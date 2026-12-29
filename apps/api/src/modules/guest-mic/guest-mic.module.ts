import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { GuestMicIdleController } from "./guest-mic.controller";
import { GuestMicIdleService } from "./guest-mic.service";

@Module({
  imports: [AuthModule],
  controllers: [GuestMicIdleController],
  providers: [GuestMicIdleService],
})
export class GuestMicIdleModule {}
