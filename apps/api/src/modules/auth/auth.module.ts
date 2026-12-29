import { Global, Module } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { PasswordService } from "./password.service";
import { TokenService } from "./token.service";
import { VerificationService } from "./verification.service";

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, PasswordService, TokenService, AuthGuard, VerificationService],
  exports: [AuthService, PasswordService, TokenService, AuthGuard, VerificationService],
})
export class AuthModule {}
