import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { PersistenceError } from "../../common/persistence/errors";
import { AuthService } from "../auth/auth.service";
import { EntitlementService } from "./entitlement.service";

const OPEN_PREFIXES = [
  "/health",
  "/v1/auth",
  "/v1/billing",
  "/v1/app/release",
  "/v1/app/package",
  "/v1/app/download",
  "/v1/app/verify/download",
  "/v1/app/icon",
  "/v1/admin",
  "/v1/system",
];

@Injectable()
export class EntitlementGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly entitlement: EntitlementService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { principal?: { hotel_owner_id?: string | null; hotel_id?: string | null; role?: string } }>();
    const path = (req.originalUrl || req.url || "").split("?")[0] ?? "";
    if (OPEN_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(prefix))) {
      return true;
    }
    const header = req.header("authorization");
    if (!header) return true;
    try {
      const principal = await this.auth.resolveAccessToken(header);
      await this.entitlement.assertPrincipal(principal);
    } catch (err) {
      if (err instanceof PersistenceError) throw err;
      return true;
    }
    return true;
  }
}
