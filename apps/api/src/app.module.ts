import { Module } from "@nestjs/common";
import { PersistenceModule } from "./common/persistence";
import { HealthController } from "./health.controller";
import { AuthModule } from "./modules/auth/auth.module";
import { PrismaModule } from "./prisma/prisma.module";

@Module({
  imports: [PrismaModule, PersistenceModule, AuthModule],
  controllers: [HealthController],
})
export class AppModule {}

