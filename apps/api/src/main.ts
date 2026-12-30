import "reflect-metadata";
import { config as loadDotenv } from "dotenv";
import { resolve } from "node:path";
import type { Server } from "node:http";
import { json, urlencoded, type Request } from "express";
import { NestFactory } from "@nestjs/core";
import { loadApiEnv } from "@hotel/config";
import { AppModule } from "./app.module";
import { ApiExceptionFilter } from "./common/http/api-exception.filter";

// Load repo-root .env for local development; production injects real env vars.
loadDotenv({ path: resolve(__dirname, "../../../.env") });

function isLocalOrLanHost(host: string): boolean {
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

/** 语音双工 NDJSON 路由需保留原始 request stream，跳过 JSON body parser。 */
/** 安装包按原始字节上传，不能先被 JSON 解析吃掉 */
function isPackageUpload(req: Request): boolean {
  const path = (req.originalUrl || req.url || "").split("?")[0] ?? "";
  return req.method === "POST" && (path.endsWith("/v1/app/release/package") || path.endsWith("/v1/app/icon"));
}

function isVoiceDuplexPath(req: Request): boolean {
  const path = (req.originalUrl || req.url || "").split("?")[0] ?? "";
  return (
    path.endsWith("/v1/ai/voice/asr/stream") ||
    path.endsWith("/v1/ai/voice/tts/bidirection")
  );
}

async function bootstrap() {
  const env = loadApiEnv();
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn", "log"],
    bodyParser: false,
  });

  app.use(
    json({
      limit: "12mb",
      type: (req) => {
        if (isVoiceDuplexPath(req as Request) || isPackageUpload(req as Request)) return false;
        const contentType = req.headers["content-type"] ?? "";
        return contentType.includes("application/json");
      },
    }),
  );
  app.use(
    urlencoded({
      extended: true,
      type: (req) => {
        if (isVoiceDuplexPath(req as Request) || isPackageUpload(req as Request)) return false;
        const contentType = req.headers["content-type"] ?? "";
        return contentType.includes("application/x-www-form-urlencoded");
      },
    }),
  );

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
          if (isLocalOrLanHost(host)) {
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
