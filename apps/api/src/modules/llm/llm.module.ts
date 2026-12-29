import { Global, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { TokenUsageModule } from "../token-usage/token-usage.module";
import { LlmService } from "./llm.service";
import { LlmSettingsService } from "./llm-settings.service";
import { LlmSettingsController } from "./llm-settings.controller";

@Global()
@Module({
  imports: [AuditModule, TokenUsageModule],
  controllers: [LlmSettingsController],
  providers: [LlmSettingsService, LlmService],
  exports: [LlmService, LlmSettingsService, TokenUsageModule],
})
export class LlmModule {}
