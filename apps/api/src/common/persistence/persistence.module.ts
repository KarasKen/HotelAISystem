import { Global, Module } from "@nestjs/common";
import { IdempotencyRepository } from "./idempotency.repository";
import { TaskEventWriter } from "./task-event.writer";

@Global()
@Module({
  providers: [IdempotencyRepository, TaskEventWriter],
  exports: [IdempotencyRepository, TaskEventWriter],
})
export class PersistenceModule {}
