import { Module, RequestMethod, type MiddlewareConsumer, type NestModule } from "@nestjs/common";
import { portalMiddleware } from "./portal.middleware";
import { PersistenceModule } from "./common/persistence";
import { HealthController } from "./health.controller";
import { AccessControlModule } from "./modules/access-control";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { ConfigurationModule } from "./modules/configuration/configuration.module";
import { AiAvatarModule } from "./modules/ai-avatar/ai-avatar.module";
import { OrganizationModule } from "./modules/organization/organization.module";
import { RoomDeviceModule } from "./modules/room-device/room-device.module";
import { AiConfigModule } from "./modules/ai-config/ai-config.module";
import { AiOrchestrationModule } from "./modules/ai-orchestration/ai-orchestration.module";
import { AssignmentModule } from "./modules/assignment/assignment.module";
import { ConversationModule } from "./modules/conversation/conversation.module";
import { KnowledgeModule } from "./modules/knowledge/knowledge.module";
import { LlmModule } from "./modules/llm/llm.module";
import { SystemSettingsModule } from "./modules/system-settings/system-settings.module";
import { NotificationModule } from "./modules/notification/notification.module";
import { RealtimeModule } from "./modules/realtime/realtime.module";
import { HotelKnowledgeModule } from "./modules/hotel-knowledge/hotel-knowledge.module";
import { ServicePolicyModule } from "./modules/service-policy/service-policy.module";
import { ServiceCatalogModule } from "./modules/service-catalog/service-catalog.module";
import { SlaModule } from "./modules/sla/sla.module";
import { TaskModule } from "./modules/task/task.module";
import { StayBindingModule } from "./modules/stay-binding/stay-binding.module";
import { GuestAccessModule } from "./modules/guest-access/guest-access.module";
import { DeviceHealthModule } from "./modules/device-health/device-health.module";
import { PrivacyModule } from "./modules/privacy/privacy.module";
import { MetricsModule } from "./modules/metrics/metrics.module";
import { ChatModule } from "./modules/chat/chat.module";
import { HotelFinanceModule } from "./modules/hotel-finance/hotel-finance.module";
import { TokenUsageModule } from "./modules/token-usage/token-usage.module";
import { VoiceModule } from "./modules/voice/voice.module";
import { ArchiveModule } from "./modules/archive/archive.module";
import { PrismaModule } from "./prisma/prisma.module";
import { TranslateModule } from "./modules/translate/translate.module";
import { BillingModule } from "./modules/billing/billing.module";
import { GuestMicIdleModule } from "./modules/guest-mic/guest-mic.module";
import { BranchTimezoneModule } from "./modules/branch-timezone/branch-timezone.module";

@Module({
  imports: [
    PrismaModule,
    TranslateModule,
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
    SystemSettingsModule,
    AiAvatarModule,
    ServicePolicyModule,
    HotelKnowledgeModule,
    ConversationModule,
    AiOrchestrationModule,
    NotificationModule,
    TaskModule,
    AssignmentModule,
    SlaModule,
    RealtimeModule,
    StayBindingModule,
    GuestAccessModule,
    DeviceHealthModule,
    PrivacyModule,
    MetricsModule,
    ChatModule,
    HotelFinanceModule,
    TokenUsageModule,
    VoiceModule,
    ArchiveModule,
    BillingModule,
    GuestMicIdleModule,
    BranchTimezoneModule,
  ],
  controllers: [HealthController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(portalMiddleware()).forRoutes(
      { path: "/", method: RequestMethod.ALL },
      { path: "*", method: RequestMethod.ALL },
    );
  }
}





