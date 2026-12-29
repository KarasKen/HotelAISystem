import { Module } from "@nestjs/common";
import { ConfigurationModule } from "../configuration/configuration.module";
import { AiConfigController } from "./ai-config.controller";
import { AiConfigService } from "./ai-config.service";

@Module({
  imports: [ConfigurationModule],
  controllers: [AiConfigController],
  providers: [AiConfigService],
  exports: [AiConfigService],
})
export class AiConfigModule {}
