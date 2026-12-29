import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AiVoiceCatalogService } from "./ai-voice-catalog.service";
import { VoiceController } from "./voice.controller";
import { VoiceGateway } from "./voice.gateway";
import { VoiceService } from "./voice.service";

@Module({
  imports: [AuthModule],
  controllers: [VoiceController],
  providers: [VoiceService, VoiceGateway, AiVoiceCatalogService],
  exports: [VoiceService, AiVoiceCatalogService],
})
export class VoiceModule {}
