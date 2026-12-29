import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import type { AuthedRequest } from "./auth.guard";

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPrincipal => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.principal) {
      throw new Error("AuthGuard must run before CurrentPrincipal");
    }
    return req.principal;
  },
);
