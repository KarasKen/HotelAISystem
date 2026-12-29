import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  ConversationArchiveStatus,
  RECYCLE_BIN_RETENTION_DAYS,
  TaskArchiveStatus,
} from "@hotel/domain";
import { PrismaService } from "../../prisma/prisma.service";

/**
 * Retention job:
 * - Optional DATA_RETENTION_DAYS: anonymize expired revoked binding labels (C040).
 * - Recycle bin: hard-clear recycled chat bodies + mark tasks purged after 30 days (product-frozen).
 * Never deletes audit logs or task_events rows.
 */
@Injectable()
export class RetentionJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.run().catch((e) => this.logger.warn(String(e)));
    }, 6 * 60 * 60 * 1000);
    // First pass shortly after boot.
    void this.run().catch((e) => this.logger.warn(String(e)));
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run() {
    const anonymized = await this.anonymizeBindings();
    const recycle = await this.purgeRecycleBin();
    return { ...anonymized, ...recycle, idempotent: true };
  }

  private async anonymizeBindings() {
    const days = Number(process.env.DATA_RETENTION_DAYS ?? "0");
    if (!days || days <= 0) {
      return { anonymized_bindings: 0, binding_retention: "unconfigured" as const };
    }
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const result = await this.prisma.guestBinding.updateMany({
      where: {
        status: "revoked",
        unboundAt: { lt: cutoff },
        guestLabel: { not: null },
      },
      data: { guestLabel: null },
    });
    return { anonymized_bindings: result.count, binding_retention: "applied" as const };
  }

  private async purgeRecycleBin() {
    const cutoff = new Date(Date.now() - RECYCLE_BIN_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const recycledConversations = await this.prisma.conversation.findMany({
      where: {
        archiveStatus: ConversationArchiveStatus.RECYCLED,
        recycledAt: { lt: cutoff },
      },
      select: { id: true },
      take: 500,
    });
    const conversationIds = recycledConversations.map((row) => row.id);

    let deleted_messages = 0;
    if (conversationIds.length) {
      const deleted = await this.prisma.message.deleteMany({
        where: { conversationId: { in: conversationIds } },
      });
      deleted_messages = deleted.count;
      await this.prisma.conversation.updateMany({
        where: { id: { in: conversationIds } },
        data: { archiveStatus: ConversationArchiveStatus.PURGED },
      });
    }

    const purgedTasks = await this.prisma.task.updateMany({
      where: {
        archiveStatus: TaskArchiveStatus.RECYCLED,
        recycledAt: { lt: cutoff },
      },
      data: {
        archiveStatus: TaskArchiveStatus.PURGED,
        configSnapshot: { purged: true, reason: "recycle_bin_30d" },
      },
    });

    return {
      recycle_purged_conversations: conversationIds.length,
      recycle_deleted_messages: deleted_messages,
      recycle_purged_tasks: purgedTasks.count,
      recycle_retention_days: RECYCLE_BIN_RETENTION_DAYS,
    };
  }
}
