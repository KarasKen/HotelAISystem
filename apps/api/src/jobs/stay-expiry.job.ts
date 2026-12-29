import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { GuestAccessService } from "../modules/guest-access/guest-access.service";
import { PrismaService } from "../prisma/prisma.service";

/** Periodic checkout/expiry revocation — only revokes permissions, never deletes history. */
@Injectable()
export class StayExpiryJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StayExpiryJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly guestAccess: GuestAccessService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.tick().catch((err) => this.logger.warn(`stay expiry tick failed: ${String(err)}`));
    }, 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    const due = await this.prisma.stay.findMany({
      where: {
        status: "active",
        checkOutAt: { lte: new Date() },
      },
      take: 50,
    });

    for (const stay of due) {
      await this.prisma.stay.update({
        where: { id: stay.id },
        data: { status: "checked_out" },
      });
      await this.guestAccess.revokeStayBindings(stay.id, "stay_expired");
    }

    return { processed: due.length };
  }
}
