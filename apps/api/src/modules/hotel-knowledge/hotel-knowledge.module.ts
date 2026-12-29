import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { HotelKnowledgeController } from "./hotel-knowledge.controller";
import { HotelKnowledgeService } from "./hotel-knowledge.service";

@Module({
  imports: [AuditModule],
  controllers: [HotelKnowledgeController],
  providers: [HotelKnowledgeService],
  exports: [HotelKnowledgeService],
})
export class HotelKnowledgeModule {}
