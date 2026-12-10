import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AccessControlModule } from "../access-control";
import { AuditModule } from "../audit/audit.module";
import { HotelFinanceController } from "./hotel-finance.controller";
import { HotelFinanceService } from "./hotel-finance.service";

@Module({
  imports: [AuthModule, AccessControlModule, AuditModule],
  controllers: [HotelFinanceController],
  providers: [HotelFinanceService],
  exports: [HotelFinanceService],
})
export class HotelFinanceModule {}
