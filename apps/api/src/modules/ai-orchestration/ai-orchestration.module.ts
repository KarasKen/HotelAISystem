import { Module } from "@nestjs/common";
import { ChatModule } from "../chat/chat.module";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { ServiceCatalogModule } from "../service-catalog/service-catalog.module";
import { IntentPipeline } from "./intent.pipeline";
import { KnowledgeAnswerService } from "./knowledge-answer/knowledge-answer.service";
import { OrchestrationController } from "./orchestration.controller";
import { OrchestrationService } from "./orchestration.service";
import { SafetyService } from "./safety/safety.service";
import { StaffBridgeService } from "./staff-bridge.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

@Module({
  imports: [ServiceCatalogModule, KnowledgeModule, ChatModule],
  controllers: [OrchestrationController],
  providers: [
    IntentPipeline,
    KnowledgeAnswerService,
    TaskDraftService,
    SafetyService,
    StaffBridgeService,
    OrchestrationService,
  ],
  exports: [
    IntentPipeline,
    KnowledgeAnswerService,
    TaskDraftService,
    SafetyService,
    StaffBridgeService,
    OrchestrationService,
  ],
})
export class AiOrchestrationModule {}
