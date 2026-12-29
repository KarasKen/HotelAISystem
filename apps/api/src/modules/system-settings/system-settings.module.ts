import { Global, Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AvatarRulesController } from "./avatar-rules.controller";
import { AvatarRulesService } from "./avatar-rules.service";

/** 平台级系统配置（目前：AI 形象生成总规矩） */
@Global()
@Module({
  imports: [AuditModule],
  controllers: [AvatarRulesController],
  providers: [AvatarRulesService],
  exports: [AvatarRulesService],
})
export class SystemSettingsModule {}
