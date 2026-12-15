import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { VoiceController } from "./voice.controller";
import { VoiceGateway } from "./voice.gateway";
import { VoiceService } from "./voice.service";

@Module({
  imports: [AuthModule],
  controllers: [VoiceController],
  providers: [VoiceService, VoiceGateway],
  exports: [VoiceService],
})
export class VoiceModule {}
