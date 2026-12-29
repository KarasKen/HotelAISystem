import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { TokenLimitController, TokenUsageController } from "./token-usage.controller";
import { TokenLimitService } from "./token-limit.service";
import { TokenUsageService } from "./token-usage.service";

@Module({
  imports: [AuthModule],
  controllers: [TokenUsageController, TokenLimitController],
  providers: [TokenUsageService, TokenLimitService],
  exports: [TokenUsageService, TokenLimitService],
})
export class TokenUsageModule {}
