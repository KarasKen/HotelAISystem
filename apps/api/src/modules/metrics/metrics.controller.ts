import { Controller, Get } from "@nestjs/common";
import { MetricsService } from "./metrics.service";
import { PrismaService } from "../../prisma/prisma.service";

@Controller()
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get("metrics")
  metricsDump() {
    return { counters: this.metrics.snapshot() };
  }

  @Get("health/live")
  live() {
    return { status: "alive", timestamp: new Date().toISOString() };
  }

  @Get("health/ready")
  async ready() {
    let db = "ok";
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      db = "unavailable";
    }
    const ready = db === "ok";
    return {
      status: ready ? "ready" : "degraded",
      dependencies: { postgres: db, redis: "optional" },
      timestamp: new Date().toISOString(),
    };
  }
}
