import { Module } from "@nestjs/common";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { ServiceCatalogModule } from "../service-catalog/service-catalog.module";
import { IntentPipeline } from "./intent.pipeline";
import { KnowledgeAnswerService } from "./knowledge-answer/knowledge-answer.service";
import { OrchestrationController } from "./orchestration.controller";
import { OrchestrationService } from "./orchestration.service";
import { SafetyService } from "./safety/safety.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

@Module({
  imports: [ServiceCatalogModule, KnowledgeModule],
  controllers: [OrchestrationController],
  providers: [
    IntentPipeline,
    KnowledgeAnswerService,
    TaskDraftService,
    SafetyService,
    OrchestrationService,
  ],
  exports: [IntentPipeline, KnowledgeAnswerService, TaskDraftService, SafetyService, OrchestrationService],
})
export class AiOrchestrationModule {}
