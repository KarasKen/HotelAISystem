import { Global, Module } from "@nestjs/common";
import { AccessAuditService } from "./access-audit.service";
import { AccessGuard } from "./access.guard";
import { AccessPolicyService } from "./access-policy.service";

@Global()
@Module({
  providers: [AccessPolicyService, AccessAuditService, AccessGuard],
  exports: [AccessPolicyService, AccessAuditService, AccessGuard],
})
export class AccessControlModule {}
