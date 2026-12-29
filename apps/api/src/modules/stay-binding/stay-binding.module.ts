import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AuditModule } from "../audit/audit.module";
import { GuestBindingController, StayBindingController } from "./stay-binding.controller";
import { StayBindingService } from "./stay-binding.service";

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [StayBindingController, GuestBindingController],
  providers: [StayBindingService],
  exports: [StayBindingService],
})
export class StayBindingModule {}
