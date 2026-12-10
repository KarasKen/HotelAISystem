import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";

/** Retention job — configurable days; never cascade-deletes task events/audit. */
@Injectable()
export class RetentionJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.run().catch((e) => this.logger.warn(String(e)));
    }, 6 * 60 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run() {
    const days = Number(process.env.DATA_RETENTION_DAYS ?? "0");
    if (!days || days <= 0) {
      // Unfrozen: do not hardcode business retention days.
      return { skipped: true, reason: "retention_unconfigured" };
    }
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    // Only soft-revoke expired inactive bindings; never delete audit/task_events.
    const result = await this.prisma.guestBinding.updateMany({
      where: {
        status: "revoked",
        unboundAt: { lt: cutoff },
        guestLabel: { not: null },
      },
      data: { guestLabel: null },
    });
    return { anonymized_bindings: result.count, idempotent: true };
  }
}
