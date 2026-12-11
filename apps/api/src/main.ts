import "reflect-metadata";
import { config as loadDotenv } from "dotenv";
import { resolve } from "node:path";
import type { Server } from "node:http";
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
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (env.NODE_ENV !== "production") {
        try {
          const host = new URL(origin).hostname;
          if (host === "localhost" || host === "127.0.0.1") {
            callback(null, true);
            return;
          }
        } catch {
          // Fall through to the configured origin list.
        }
      }
      callback(null, env.CORS_ORIGINS.includes(origin));
    },
    credentials: true,
  });

  await app.listen(env.API_PORT, env.API_HOST);
  const server = app.getHttpServer() as Server;
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  server.maxConnections = 2000;
  // Do not log secrets — only bind address.
  console.log(`hotel listening on http://${env.API_HOST}:${env.API_PORT}`);
}

void bootstrap();
