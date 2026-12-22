import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { TokenUsageController } from "./token-usage.controller";
import { TokenUsageService } from "./token-usage.service";

@Module({
  imports: [AuthModule],
  controllers: [TokenUsageController],
  providers: [TokenUsageService],
  exports: [TokenUsageService],
})
export class TokenUsageModule {}
