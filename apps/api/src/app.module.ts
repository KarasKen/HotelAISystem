import { Module } from "@nestjs/common";
import { PersistenceModule } from "./common/persistence";
import { HealthController } from "./health.controller";
import { PrismaModule } from "./prisma/prisma.module";

@Module({
  imports: [PrismaModule, PersistenceModule],
  controllers: [HealthController],
})
export class AppModule {}
