import { Module } from "@nestjs/common";
import { AiOrchestrationModule } from "../ai-orchestration/ai-orchestration.module";
import { ServiceCatalogModule } from "../service-catalog/service-catalog.module";
import { TaskQueryService } from "./query/task-query.service";
import { TaskController } from "./task.controller";
import { TaskService } from "./task.service";

@Module({
  imports: [ServiceCatalogModule, AiOrchestrationModule],
  controllers: [TaskController],
  providers: [TaskService, TaskQueryService],
  exports: [TaskService, TaskQueryService],
})
export class TaskModule {}
