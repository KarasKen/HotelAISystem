import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { BranchTimezoneController } from "./branch-timezone.controller";
import { BranchTimezoneService } from "./branch-timezone.service";

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [BranchTimezoneController],
  providers: [BranchTimezoneService],
})
export class BranchTimezoneModule {}
