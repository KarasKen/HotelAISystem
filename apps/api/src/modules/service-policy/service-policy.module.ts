import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { ServicePolicyController } from "./service-policy.controller";
import { ServicePolicyService } from "./service-policy.service";

/** 分店服务类目 / 禁止类目 / 酒店规矩 */
@Module({
  imports: [AuditModule],
  controllers: [ServicePolicyController],
  providers: [ServicePolicyService],
  exports: [ServicePolicyService],
})
export class ServicePolicyModule {}