import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { VoiceModule } from "../voice/voice.module";
import { AiAvatarModule } from "../ai-avatar/ai-avatar.module";
import { OrganizationController } from "./organization.controller";
import { OrganizationService } from "./organization.service";

@Module({
  imports: [AuthModule, VoiceModule, AiAvatarModule],
  controllers: [OrganizationController],
  providers: [OrganizationService],
  exports: [OrganizationService],
})
export class OrganizationModule {}
