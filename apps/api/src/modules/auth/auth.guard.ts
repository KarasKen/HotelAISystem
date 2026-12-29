import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthService } from "./auth.service";

export type AuthedRequest = Request & { principal?: AuthPrincipal };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    req.principal = await this.auth.resolveAccessToken(req.header("authorization") ?? undefined);
    return true;
  }
}
