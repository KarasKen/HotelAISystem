import { Module } from "@nestjs/common";
import { PersistenceModule } from "./common/persistence";
import { HealthController } from "./health.controller";
import { AccessControlModule } from "./modules/access-control";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { ConfigurationModule } from "./modules/configuration/configuration.module";
import { OrganizationModule } from "./modules/organization/organization.module";
import { RoomDeviceModule } from "./modules/room-device/room-device.module";
import { AiConfigModule } from "./modules/ai-config/ai-config.module";
import { AiOrchestrationModule } from "./modules/ai-orchestration/ai-orchestration.module";
import { ConversationModule } from "./modules/conversation/conversation.module";
import { KnowledgeModule } from "./modules/knowledge/knowledge.module";
import { LlmModule } from "./modules/llm/llm.module";
import { ServiceCatalogModule } from "./modules/service-catalog/service-catalog.module";
import { PrismaModule } from "./prisma/prisma.module";

@Module({
  imports: [
    PrismaModule,
    PersistenceModule,
    AuthModule,
    AccessControlModule,
    AuditModule,
    ConfigurationModule,
    OrganizationModule,
    RoomDeviceModule,
    ServiceCatalogModule,
    KnowledgeModule,
    AiConfigModule,
    LlmModule,
    ConversationModule,
    AiOrchestrationModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}




