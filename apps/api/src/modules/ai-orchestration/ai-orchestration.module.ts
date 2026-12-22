import { Module } from "@nestjs/common";
import { ChatModule } from "../chat/chat.module";
import { RealtimeModule } from "../realtime/realtime.module";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { ServiceCatalogModule } from "../service-catalog/service-catalog.module";
import { HotelKnowledgeModule } from "../hotel-knowledge/hotel-knowledge.module";
import { ServicePolicyModule } from "../service-policy/service-policy.module";
import { IntentPipeline } from "./intent.pipeline";
import { KnowledgeAnswerService } from "./knowledge-answer/knowledge-answer.service";
import { GuestStayChatService } from "./guest-stay-chat.service";
import { OrchestrationController } from "./orchestration.controller";
import { OrchestrationService } from "./orchestration.service";
import { SafetyService } from "./safety/safety.service";
import { StaffBridgeService } from "./staff-bridge.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

@Module({
  imports: [
    ServiceCatalogModule,
    ServicePolicyModule,
    HotelKnowledgeModule,
    KnowledgeModule,
    ChatModule,
    RealtimeModule,
  ],
  controllers: [OrchestrationController],
  providers: [
    IntentPipeline,
    KnowledgeAnswerService,
    TaskDraftService,
    SafetyService,
    StaffBridgeService,
    GuestStayChatService,
    OrchestrationService,
  ],
  exports: [
    IntentPipeline,
    KnowledgeAnswerService,
    TaskDraftService,
    SafetyService,
    StaffBridgeService,
    GuestStayChatService,
    OrchestrationService,
  ],
})
export class AiOrchestrationModule {}
