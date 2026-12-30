import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Socket } from "node:net";
import { Queue, Worker, type Job } from "bullmq";
import { loadApiEnv } from "@hotel/config";
import { TaskAction, TaskStatus } from "@hotel/domain";
import { TaskEventWriter } from "../../common/persistence/task-event.writer";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../notification/notification.service";
import { DEFAULT_BRANCH_TIMEZONE, safeBranchTimeZone, zonedMinutesOfDay } from "../../common/timezone";

export interface SlaComputation {
  accept_due_at: string;
  complete_due_at: string;
  off_hours_deferred: boolean;
}

@Injectable()
export class SlaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaService.name);
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: TaskEventWriter,
    private readonly notifications: NotificationService,
  ) {}

  async onModuleInit() {
    try {
      const env = loadApiEnv();
      if (!(await redisReachable(env.REDIS_URL))) {
        this.logger.warn("Redis unavailable; SLA queue stays disabled");
        return;
      }
      const connection = {
        url: env.REDIS_URL,
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
        retryStrategy: (times: number) => (times > 3 ? null : Math.min(times * 200, 1000)),
      };
      this.queue = new Queue("task-sla", { connection });
      this.worker = new Worker(
        "task-sla",
        async (job: Job) => this.handleJob(job),
        { connection },
      );
      this.queue.on("error", (err) => this.logger.warn(`sla queue error: ${err.message}`));
      this.worker.on("error", (err) => this.logger.warn(`sla worker error: ${err.message}`));
      this.worker.on("failed", (job, err) => {
        this.logger.warn(`sla job failed id=${job?.id} ${err.message}`);
      });
    } catch (error) {
      this.logger.warn(
        `SLA queue not started: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
  }

  compute(input: {
    priority: string;
    accept_minutes?: number;
    complete_minutes?: number;
    business_hours?: { windows?: Array<{ start: string; end: string }> };
    now?: Date;
    /** 分店 IANA 时区；营业时段按酒店当地时间判断 */
    timezone?: string;
  }): SlaComputation {
    const now = input.now ?? new Date();
    const acceptMin = input.accept_minutes ?? (input.priority === "urgent" ? 5 : 15);
    const completeMin = input.complete_minutes ?? (input.priority === "urgent" ? 30 : 120);
    const timeZone = safeBranchTimeZone(input.timezone ?? DEFAULT_BRANCH_TIMEZONE);

    // Off-hours strategy: defer start to next window if configured and currently closed.
    let offHours = false;
    let start = now;
    if (input.business_hours?.windows?.length) {
      const hour = zonedMinutesOfDay(now, timeZone);
      const open = input.business_hours.windows.some((w) => {
        const [sh, sm] = w.start.split(":").map(Number);
        const [eh, em] = w.end.split(":").map(Number);
        const from = (sh ?? 0) * 60 + (sm ?? 0);
        const to = (eh ?? 0) * 60 + (em ?? 0);
        return hour >= from && hour <= to;
      });
      if (!open) {
        offHours = true;
        // Defer to next hour boundary as simple policy
        start = new Date(now.getTime() + 60 * 60 * 1000);
      }
    }

    return {
      accept_due_at: new Date(start.getTime() + acceptMin * 60_000).toISOString(),
      complete_due_at: new Date(start.getTime() + completeMin * 60_000).toISOString(),
      off_hours_deferred: offHours,
    };
  }

  async scheduleForTask(taskId: string, version: number, dueAt: string, kind: "remind" | "escalate") {
    if (!this.queue) return { scheduled: false as const, reason: "redis_unavailable" };
    const jobId = `${taskId}:${version}:${kind}`;
    const delay = Math.max(0, new Date(dueAt).getTime() - Date.now());
    await this.queue.add(
      kind,
      { taskId, version, kind },
      { jobId, delay, removeOnComplete: true, removeOnFail: 100 },
    );
    return { scheduled: true as const, job_id: jobId };
  }

  async cancelForTask(taskId: string, version: number) {
    if (!this.queue) return;
    for (const kind of ["remind", "escalate"] as const) {
      const job = await this.queue.getJob(`${taskId}:${version}:${kind}`);
      if (job) await job.remove();
    }
  }

  private async handleJob(job: Job<{ taskId: string; version: number; kind: string }>) {
    const task = await this.prisma.task.findUnique({ where: { id: job.data.taskId } });
    if (!task || task.version !== job.data.version) {
      // Stale schedule after state change — idempotent no-op
      return;
    }
    if (job.data.kind === "remind") {
      const room = task.roomId
        ? await this.prisma.room.findUnique({
            where: { id: task.roomId },
            select: { roomNumber: true },
          })
        : null;
      const roomText = room?.roomNumber ? `（房间 ${room.roomNumber}）` : "";
      await this.notifications.enqueue({
        hotel_owner_id: task.hotelOwnerId,
        hotel_id: task.hotelId,
        branch_id: task.branchId,
        recipient_account_id: task.assigneeId ?? task.sourceAiCreatedByAdminId ?? "",
        title: "任务即将超时",
        body: `任务 ${task.id}${roomText} 即将超时`,
        task_id: task.id,
        dedupe_key: `sla_remind:${task.id}:${task.version}`,
      });
      return;
    }
    if (
      job.data.kind === "escalate" &&
      (task.status === TaskStatus.PENDING_ACCEPT || task.status === TaskStatus.IN_SERVICE)
    ) {
      await this.events.transitionStatus({
        taskId: task.id,
        hotelOwnerId: task.hotelOwnerId,
        hotelId: task.hotelId,
        branchId: task.branchId,
        expectedVersion: task.version,
        fromStatus: task.status,
        toStatus: TaskStatus.MANUAL_HANDLE,
        action: TaskAction.ESCALATE_MANUAL,
        reasonCode: "sla_timeout",
        reasonText: "SLA escalate",
      });
    }
  }
}

function redisReachable(url: string, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(url);
      const socket = new Socket();
      const done = (ok: boolean) => {
        socket.removeAllListeners();
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(timeoutMs);
      socket.once("connect", () => done(true));
      socket.once("timeout", () => done(false));
      socket.once("error", () => done(false));
      socket.connect(Number(parsed.port || 6379), parsed.hostname || "127.0.0.1");
    } catch {
      resolve(false);
    }
  });
}
