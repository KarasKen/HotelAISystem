import { Module } from "@nestjs/common";
import { NotificationModule } from "../notification/notification.module";
import { SlaService } from "./sla.service";

@Module({
  imports: [NotificationModule],
  providers: [SlaService],
  exports: [SlaService],
})
export class SlaModule {}
