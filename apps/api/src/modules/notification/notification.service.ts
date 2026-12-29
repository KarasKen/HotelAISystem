import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Queue, Worker, type Job } from "bullmq";
import { createHash } from "node:crypto";
import { loadApiEnv } from "@hotel/config";
import { PrismaService } from "../../prisma/prisma.service";

export type NotifyChannel = "staff_app" | "web" | "guest_pad" | "guest_app" | "frontdesk" | "inbox";

@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationService.name);
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    try {
      const env = loadApiEnv();
      const connection = { url: env.REDIS_URL };
      this.queue = new Queue("notifications", { connection });
      this.worker = new Worker(
        "notifications",
        async (job: Job) => this.deliver(job.data as Parameters<NotificationService["enqueue"]>[0]),
        { connection },
      );
    } catch (error) {
      this.logger.warn(
        `Notification queue not started: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
  }

  renderTemplate(
    event: "new_task" | "accepted" | "sla_warn" | "sla_overdue" | "completed" | "closed",
    channel: NotifyChannel,
    vars: Record<string, string>,
  ) {
    const titleMap = {
      new_task: "新任务",
      accepted: "任务已接单",
      sla_warn: "即将超时",
      sla_overdue: "已超时",
      completed: "任务完成",
      closed: "任务关闭",
    } as const;
    // Channel-specific trimming — never leak finance fields
    const safe = { ...vars };
    delete safe.points_balance;
    delete safe.money_balance;
    return {
      channel,
      title: titleMap[event],
      body: Object.entries(safe)
        .map(([k, v]) => `${k}:${v}`)
        .join(" "),
    };
  }

  async enqueue(input: {
    hotel_owner_id: string;
    hotel_id: string;
    branch_id: string;
    recipient_account_id: string;
    title: string;
    body: string;
    task_id?: string | null;
    conversation_id?: string | null;
    dedupe_key: string;
    channel?: NotifyChannel;
  }) {
    if (!input.recipient_account_id) return { skipped: true as const };

    const jobId = createHash("sha256").update(input.dedupe_key).digest("hex").slice(0, 32);
    if (this.queue) {
      await this.queue.add("deliver", input, {
        jobId,
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
      });
      return { queued: true as const, job_id: jobId, channel: input.channel ?? "inbox" };
    }
    // Fallback inbox adapter when external push not configured
    await this.deliver({ ...input, channel: "inbox" });
    return { queued: false as const, delivered: "inbox" as const, job_id: jobId };
  }

  private async deliver(input: {
    hotel_owner_id: string;
    hotel_id: string;
    branch_id: string;
    recipient_account_id: string;
    title: string;
    body: string;
    task_id?: string | null;
    conversation_id?: string | null;
    channel?: NotifyChannel;
  }) {
    // Channel failure must not roll back tasks — only notification state.
    await this.prisma.notification.create({
      data: {
        hotelOwnerId: input.hotel_owner_id,
        hotelId: input.hotel_id,
        branchId: input.branch_id,
        recipientAccountId: input.recipient_account_id,
        title: `[${input.channel ?? "inbox"}] ${input.title}`,
        body: input.body,
        taskId: input.task_id ?? null,
        conversationId: input.conversation_id ?? null,
      },
    });
  }
}
