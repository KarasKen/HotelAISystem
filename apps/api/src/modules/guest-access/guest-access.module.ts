import { Module, forwardRef } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { StayBindingModule } from "../stay-binding/stay-binding.module";
import { GuestAccessService } from "./guest-access.service";
import { GuestBindingGuard } from "./guest-binding.guard";
import { StayExpiryJob } from "../../jobs/stay-expiry.job";

@Module({
  imports: [AuditModule, forwardRef(() => StayBindingModule)],
  providers: [GuestAccessService, GuestBindingGuard, StayExpiryJob],
  exports: [GuestAccessService, GuestBindingGuard, StayExpiryJob],
})
export class GuestAccessModule {}
