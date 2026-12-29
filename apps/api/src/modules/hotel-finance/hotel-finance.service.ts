import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { MetricsService } from "../metrics/metrics.service";

@Injectable()
export class HotelFinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly metrics: MetricsService,
  ) {}

  async summary(actor: AuthPrincipal, hotelId: string) {
    const decision = this.policies.canViewSensitive(actor);
    if (!decision.allowed || actor.role === AccountRole.BRANCH_ADMIN || actor.role === AccountRole.STAFF) {
      this.metrics.accessDenied("finance_summary");
      await this.audit.append({
        actor,
        hotelId,
        action: AuditActions.SENSITIVE_ACCESS,
        targetType: "hotel_finance",
        targetId: hotelId,
        afterSummary: { purpose: "finance.summary", result: "denied" },
        // Never log balance values
      });
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Finance summary owner-only");
    }

    const row = await this.prisma.hotelFinance.findUnique({ where: { hotelId } });
    if (!row) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Finance record not found");
    }
    if (actor.role === AccountRole.HOTEL_OWNER && actor.hotel_owner_id !== row.hotelOwnerId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Owner scope mismatch");
    }

    await this.audit.append({
      actor,
      hotelOwnerId: row.hotelOwnerId,
      hotelId: row.hotelId,
      action: AuditActions.SENSITIVE_ACCESS,
      targetType: "hotel_finance",
      targetId: row.id,
      afterSummary: { purpose: "finance.summary", result: "allowed" },
    });

    return {
      hotel_id: row.hotelId,
      points_balance: row.pointsBalance,
      money_balance_cents: row.moneyBalanceCents.toString(),
      version: row.version,
      updated_at: row.updatedAt.toISOString(),
    };
  }
}
