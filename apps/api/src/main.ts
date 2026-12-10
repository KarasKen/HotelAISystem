import "reflect-metadata";
import { config as loadDotenv } from "dotenv";
import { resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import { loadApiEnv } from "@hotel/config";
import { AppModule } from "./app.module";
import { ApiExceptionFilter } from "./common/http/api-exception.filter";

// Load repo-root .env for local development; production injects real env vars.
loadDotenv({ path: resolve(__dirname, "../../../.env") });

async function bootstrap() {
  const env = loadApiEnv();
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn", "log"],
  });

  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
  });

  await app.listen(env.API_PORT, env.API_HOST);
  // Do not log secrets — only bind address.
  console.log(`api listening on http://${env.API_HOST}:${env.API_PORT}`);
}

void bootstrap();
