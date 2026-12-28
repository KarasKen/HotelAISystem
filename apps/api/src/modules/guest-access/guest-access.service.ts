import { Injectable } from "@nestjs/common";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { EntitlementService } from "../billing/entitlement.service";

export interface GuestBindingRow {
  id: string;
  hotelOwnerId: string;
  hotelId: string;
  branchId: string;
  stayId: string;
  roomId: string;
  guestAccountId: string;
  status: string;
  writeEnabled: boolean;
  unboundAt: Date | null;
}

@Injectable()
export class GuestAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entitlement: EntitlementService,
  ) {}

  /**
   * Validate hotel/room/stay/binding on every guest message, task query, and binding op.
   * Cross-room/hotel/stay access is rejected server-side.
   */
  async assertBindingAccess(
    binding: GuestBindingRow,
    opts: {
      hotel_id?: string;
      room_id?: string;
      stay_id?: string;
      require_write?: boolean;
    } = {},
  ) {
    if (binding.unboundAt || binding.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Binding revoked");
    }
    await this.entitlement.assertHotel(binding.hotelOwnerId, binding.hotelId);

    const stay = await this.prisma.stay.findUnique({ where: { id: binding.stayId } });
    if (!stay || stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Stay inactive");
    }

    if (opts.hotel_id && opts.hotel_id !== binding.hotelId) {
      await this.auditCrossAccess(binding, "cross_hotel");
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-hotel guest access denied");
    }
    if (opts.room_id && opts.room_id !== binding.roomId) {
      await this.auditCrossAccess(binding, "cross_room");
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-room guest access denied");
    }
    if (opts.stay_id && opts.stay_id !== binding.stayId) {
      await this.auditCrossAccess(binding, "cross_stay");
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-stay guest access denied");
    }

    if (opts.require_write && !binding.writeEnabled) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Guest write revoked after checkout");
    }

    return {
      binding_id: binding.id,
      stay_id: binding.stayId,
      room_id: binding.roomId,
      hotel_id: binding.hotelId,
      branch_id: binding.branchId,
      guest_account_id: binding.guestAccountId,
      write_enabled: binding.writeEnabled,
      can_send: binding.writeEnabled,
    };
  }

  /** Checkout / expiry job: revoke write only; keep task/session history. */
  async revokeStayBindings(stayId: string, reason: string) {
    const stay = await this.prisma.stay.findUnique({ where: { id: stayId } });
    if (!stay) return { revoked: 0 };

    const result = await this.prisma.guestBinding.updateMany({
      where: { stayId, status: "active", unboundAt: null },
      data: {
        status: "revoked",
        writeEnabled: false,
        unboundAt: new Date(),
        revokeReason: reason,
      },
    });

    if (result.count > 0) {
      await this.audit.append({
        hotelOwnerId: stay.hotelOwnerId,
        hotelId: stay.hotelId,
        branchId: stay.branchId,
        action: AuditActions.REMOTE_BINDING_REVOKE,
        targetType: "stay",
        targetId: stayId,
        afterSummary: { reason, revoked_bindings: result.count, history_preserved: true },
      });
    }

    return { revoked: result.count };
  }

  private async auditCrossAccess(binding: GuestBindingRow, reason: string) {
    await this.audit.append({
      hotelOwnerId: binding.hotelOwnerId,
      hotelId: binding.hotelId,
      branchId: binding.branchId,
      action: "guest_access.denied",
      targetType: "guest_binding",
      targetId: binding.id,
      afterSummary: { reason },
    });
  }
}
