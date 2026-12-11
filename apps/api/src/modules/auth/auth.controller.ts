import { Body, Controller, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthService } from "./auth.service";
import { AuthGuard, type AuthedRequest } from "./auth.guard";
import { CurrentPrincipal } from "./current-principal.decorator";

@Controller("v1/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("login")
  @HttpCode(200)
  login(@Body() body: unknown) {
    return this.auth.login(body);
  }

  @Post("register")
  @HttpCode(201)
  register(@Body() body: unknown) {
    return this.auth.register(body);
  }

  @Post("refresh")
  @HttpCode(200)
  refresh(@Body() body: unknown) {
    return this.auth.refresh(body);
  }

  @Post("logout")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async logout(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: { refresh_token?: string }) {
    await this.auth.logout(principal.account_id, body?.refresh_token);
  }

  @Post("revoke-all")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async revokeAll(@CurrentPrincipal() principal: AuthPrincipal) {
    await this.auth.revokeAllSessions(principal.account_id);
  }

  @Post("me")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  me(@CurrentPrincipal() principal: AuthPrincipal, @Req() _req: AuthedRequest) {
    return { principal };
  }
}
