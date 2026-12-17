import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AccountAvatarController, AiAvatarController } from "./ai-avatar.controller";
import { AiAvatarService } from "./ai-avatar.service";

/** AI 账号人设形象（依赖全局的 LlmModule / SystemSettingsModule） */
@Module({
  imports: [AuditModule],
  controllers: [AiAvatarController, AccountAvatarController],
  providers: [AiAvatarService],
  exports: [AiAvatarService],
})
export class AiAvatarModule {}
