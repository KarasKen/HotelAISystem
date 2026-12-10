import { Module } from "@nestjs/common";
import { PrivacyService } from "./privacy.service";
import { RetentionJob } from "./retention.job";
import { PrivacyExportController } from "./privacy-export.controller";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [PrivacyExportController],
  providers: [PrivacyService, RetentionJob],
  exports: [PrivacyService, RetentionJob],
})
export class PrivacyModule {}
