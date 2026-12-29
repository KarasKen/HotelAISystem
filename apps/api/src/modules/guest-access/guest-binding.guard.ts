import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { StayBindingService } from "../stay-binding/stay-binding.service";
import { GuestAccessService } from "./guest-access.service";

export type GuestRequest = Request & {
  guestBinding?: Awaited<ReturnType<StayBindingService["resolveByToken"]>>;
  guestContext?: Awaited<ReturnType<GuestAccessService["assertBindingAccess"]>>;
};

@Injectable()
export class GuestBindingGuard implements CanActivate {
  constructor(
    private readonly stays: StayBindingService,
    private readonly guestAccess: GuestAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<GuestRequest>();
    const header = req.header("x-guest-token") ?? req.header("authorization")?.replace(/^Bearer\s+/i, "");
    if (!header) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Missing guest token");
    }
    const binding = await this.stays.resolveByToken(header);
    const ctx = await this.guestAccess.assertBindingAccess(binding, {
      hotel_id: typeof req.body?.hotel_id === "string" ? req.body.hotel_id : undefined,
      room_id: typeof req.body?.room_id === "string" ? req.body.room_id : undefined,
      stay_id: typeof req.body?.stay_id === "string" ? req.body.stay_id : undefined,
      require_write: req.method !== "GET" && req.method !== "HEAD",
    });
    req.guestBinding = binding;
    req.guestContext = ctx;
    return true;
  }
}
