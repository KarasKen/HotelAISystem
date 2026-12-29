import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { PrivacyService } from "./privacy.service";

@Controller("v1/privacy")
@UseGuards(AuthGuard)
export class PrivacyExportController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly privacy: PrivacyService,
    private readonly audit: AuditService,
  ) {}

  @Get("export/minimal")
  async exportMinimal(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId: string,
    @Query("branch_id") branchId?: string,
  ) {
    if (
      principal.role !== AccountRole.HOTEL_OWNER &&
      principal.role !== AccountRole.BRANCH_ADMIN &&
      principal.role !== AccountRole.SYSTEM_ADMIN
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Export denied");
    }

    const stays = await this.prisma.stay.findMany({
      where: {
        hotelId,
        ...(branchId ? { branchId } : {}),
      },
      take: 100,
      orderBy: { createdAt: "desc" },
    });

    await this.audit.append({
      actor: principal,
      hotelId,
      branchId: branchId ?? principal.branch_id,
      action: AuditActions.SENSITIVE_ACCESS,
      targetType: "privacy_export",
      targetId: hotelId,
      afterSummary: { kind: "minimal", count: stays.length },
    });

    return {
      stays: stays.map((s) =>
        this.privacy.projectTask(principal, {
          stay_id: s.id,
          room_id: s.roomId,
          status: s.status,
          check_in_at: s.checkInAt.toISOString(),
        }),
      ),
    };
  }
}
