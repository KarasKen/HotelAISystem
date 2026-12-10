import { Global, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { LlmService } from "./llm.service";
import { LlmSettingsService } from "./llm-settings.service";
import { LlmSettingsController } from "./llm-settings.controller";

@Global()
@Module({
  imports: [AuditModule],
  controllers: [LlmSettingsController],
  providers: [LlmSettingsService, LlmService],
  exports: [LlmService, LlmSettingsService],
})
export class LlmModule {}
