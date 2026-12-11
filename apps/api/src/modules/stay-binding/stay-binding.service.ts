import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { loadApiEnv } from "@hotel/config";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { TokenService } from "../auth/token.service";

const CODE_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class StayBindingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
  ) {}

  private hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  async createStay(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      room_id: string;
      check_in_at?: string;
    },
  ) {
    this.assertStaffScope(actor, input.hotel_id, input.branch_id);
    const room = await this.prisma.room.findFirst({
      where: { id: input.room_id, hotelId: input.hotel_id, branchId: input.branch_id },
    });
    if (!room) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Room not found in hotel/branch");
    }

    const stay = await this.prisma.stay.create({
      data: {
        hotelOwnerId: room.hotelOwnerId,
        hotelId: room.hotelId,
        branchId: room.branchId,
        roomId: room.id,
        checkInAt: input.check_in_at ? new Date(input.check_in_at) : new Date(),
        status: "active",
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: "stay.create",
      targetType: "stay",
      targetId: stay.id,
      afterSummary: { room_id: stay.roomId, status: stay.status },
    });

    return this.serializeStay(stay);
  }

  async checkout(actor: AuthPrincipal, stayId: string) {
    const stay = await this.requireStay(stayId);
    this.assertStaffScope(actor, stay.hotelId, stay.branchId);
    if (stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Stay is not active");
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.stay.update({
        where: { id: stayId },
        data: { status: "checked_out", checkOutAt: new Date() },
      });
      await tx.guestBinding.updateMany({
        where: { stayId, status: "active", unboundAt: null },
        data: {
          status: "revoked",
          writeEnabled: false,
          unboundAt: new Date(),
          revokeReason: "checkout",
        },
      });
      await tx.stayBindingCode.updateMany({
        where: { stayId, consumedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return next;
    });

    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: AuditActions.REMOTE_BINDING_REVOKE,
      targetType: "stay",
      targetId: stayId,
      afterSummary: { reason: "checkout", write_enabled: false },
    });

    return this.serializeStay(updated);
  }

  async issueOneTimeCode(actor: AuthPrincipal, stayId: string) {
    const stay = await this.requireStay(stayId);
    this.assertStaffScope(actor, stay.hotelId, stay.branchId);
    if (stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Stay inactive");
    }

    const plaintext = randomBytes(16).toString("base64url");
    const row = await this.prisma.stayBindingCode.create({
      data: {
        hotelOwnerId: stay.hotelOwnerId,
        hotelId: stay.hotelId,
        branchId: stay.branchId,
        stayId: stay.id,
        roomId: stay.roomId,
        codeHash: this.hash(plaintext),
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: stay.hotelOwnerId,
      hotelId: stay.hotelId,
      branchId: stay.branchId,
      action: "stay.binding_code.issue",
      targetType: "stay_binding_code",
      targetId: row.id,
      afterSummary: { stay_id: stayId, expires_at: row.expiresAt.toISOString() },
    });

    return {
      code_id: row.id,
      code: plaintext,
      stay_id: stay.id,
      room_id: stay.roomId,
      hotel_id: stay.hotelId,
      expires_at: row.expiresAt.toISOString(),
    };
  }

  async consumeOneTimeCode(input: {
    code: string;
    guest_label?: string;
  }) {
    const codeHash = this.hash(input.code);
    const row = await this.prisma.stayBindingCode.findFirst({
      where: { codeHash },
      include: { stay: true },
    });
    if (!row || row.revokedAt || row.consumedAt) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "One-time code already used or invalid");
    }
    if (row.expiresAt.getTime() < Date.now()) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "One-time code expired");
    }
    if (row.stay.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Stay inactive");
    }

    const guestToken = randomBytes(32).toString("base64url");
    const tokenHash = this.hash(guestToken);

    const result = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.stayBindingCode.updateMany({
        where: { id: row.id, consumedAt: null, revokedAt: null },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new PersistenceError(ErrorReasonCode.CONFLICT, "One-time code already used");
      }

      const guest = await tx.account.create({
        data: {
          hotelOwnerId: row.hotelOwnerId,
          hotelId: row.hotelId,
          branchId: row.branchId,
          role: AccountRole.GUEST,
          displayName: input.guest_label?.slice(0, 64) || "Guest",
          status: "active",
          capabilities: [],
        },
      });

      const binding = await tx.guestBinding.create({
        data: {
          hotelOwnerId: row.hotelOwnerId,
          hotelId: row.hotelId,
          branchId: row.branchId,
          stayId: row.stayId,
          guestAccountId: guest.id,
          roomId: row.roomId,
          guestLabel: input.guest_label?.slice(0, 64) ?? null,
          tokenHash,
          status: "active",
          writeEnabled: true,
          boundAt: new Date(),
        },
      });

      return { guest, binding };
    });

    const sessionId = this.tokens.newSessionId();
    const pair = this.tokens.buildTokenPair({
      accountId: result.guest.id,
      hotelOwnerId: result.binding.hotelOwnerId,
      hotelId: result.binding.hotelId,
      branchId: result.binding.branchId,
      role: AccountRole.GUEST,
      purpose: "guest",
      sessionVersion: 0,
      capabilities: [`binding:${result.binding.id}`, `stay:${result.binding.stayId}`],
      sessionId,
    });
    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        accountId: result.guest.id,
        purpose: "guest",
        refreshTokenHash: this.tokens.hashRefreshToken(pair.refresh_token),
        sessionVersion: 0,
        expiresAt: new Date(Date.now() + loadApiEnv().JWT_REFRESH_TTL_SECONDS * 1000),
      },
    });

    await this.audit.append({
      hotelOwnerId: result.binding.hotelOwnerId,
      hotelId: result.binding.hotelId,
      branchId: result.binding.branchId,
      action: "guest_binding.create",
      targetType: "guest_binding",
      targetId: result.binding.id,
      afterSummary: {
        stay_id: result.binding.stayId,
        room_id: result.binding.roomId,
        binding_id: result.binding.id,
      },
    });

    return {
      binding_id: result.binding.id,
      stay_id: result.binding.stayId,
      room_id: result.binding.roomId,
      hotel_id: result.binding.hotelId,
      branch_id: result.binding.branchId,
      guest_account_id: result.guest.id,
      restricted_token: guestToken,
      access_token: pair.access_token,
      refresh_token: pair.refresh_token,
      token_type: pair.token_type,
      expires_in: pair.expires_in,
    };
  }

  async listBindings(actor: AuthPrincipal, stayId: string) {
    const stay = await this.requireStay(stayId);
    this.assertStaffScope(actor, stay.hotelId, stay.branchId);
    const rows = await this.prisma.guestBinding.findMany({
      where: { stayId },
      orderBy: { boundAt: "desc" },
    });
    return rows.map((b) => this.serializeBinding(b));
  }

  async revokeBinding(
    actor: AuthPrincipal,
    bindingId: string,
    reason = "hotel_revoke",
  ) {
    const binding = await this.prisma.guestBinding.findUnique({ where: { id: bindingId } });
    if (!binding) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Binding not found");
    }
    this.assertStaffScope(actor, binding.hotelId, binding.branchId);
    if (binding.unboundAt) {
      return this.serializeBinding(binding);
    }

    const updated = await this.prisma.guestBinding.update({
      where: { id: bindingId },
      data: {
        status: "revoked",
        writeEnabled: false,
        unboundAt: new Date(),
        revokeReason: reason,
      },
    });

    await this.prisma.account.update({
      where: { id: binding.guestAccountId },
      data: { sessionVersion: { increment: 1 }, status: "revoked" },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: binding.hotelOwnerId,
      hotelId: binding.hotelId,
      branchId: binding.branchId,
      action: AuditActions.REMOTE_BINDING_REVOKE,
      targetType: "guest_binding",
      targetId: bindingId,
      afterSummary: { reason, stay_id: binding.stayId },
    });

    return this.serializeBinding(updated);
  }

  async selfUnbind(guestToken: string) {
    const binding = await this.resolveByToken(guestToken);
    if (binding.unboundAt) return this.serializeBinding(binding);
    const updated = await this.prisma.guestBinding.update({
      where: { id: binding.id },
      data: {
        status: "revoked",
        writeEnabled: false,
        unboundAt: new Date(),
        revokeReason: "guest_unbind",
      },
    });
    await this.prisma.account.update({
      where: { id: binding.guestAccountId },
      data: { sessionVersion: { increment: 1 } },
    });
    await this.audit.append({
      hotelOwnerId: binding.hotelOwnerId,
      hotelId: binding.hotelId,
      branchId: binding.branchId,
      actor: {
        account_id: binding.guestAccountId,
        hotel_owner_id: binding.hotelOwnerId,
        hotel_id: binding.hotelId,
        branch_id: binding.branchId,
        role: AccountRole.GUEST,
        purpose: "guest",
        session_version: 0,
        capabilities: [],
      },
      action: AuditActions.REMOTE_BINDING_REVOKE,
      targetType: "guest_binding",
      targetId: binding.id,
      afterSummary: { reason: "guest_unbind" },
    });
    return this.serializeBinding(updated);
  }

  async resolveByToken(token: string) {
    const binding = await this.prisma.guestBinding.findUnique({
      where: { tokenHash: this.hash(token) },
    });
    if (!binding) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid guest token");
    }
    return binding;
  }

  private async requireStay(stayId: string) {
    const stay = await this.prisma.stay.findUnique({ where: { id: stayId } });
    if (!stay) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Stay not found");
    }
    return stay;
  }

  private assertStaffScope(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id) return;
    }
    if (
      actor.role === AccountRole.BRANCH_ADMIN ||
      actor.role === AccountRole.STAFF ||
      actor.role === AccountRole.SYSTEM_ADMIN ||
      actor.role === AccountRole.OPS_ADMIN
    ) {
      if (actor.hotel_id === hotelId && (!actor.branch_id || actor.branch_id === branchId)) {
        return;
      }
      if (!actor.hotel_id && (actor.role === AccountRole.SYSTEM_ADMIN || actor.role === AccountRole.OPS_ADMIN)) {
        return;
      }
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Outside stay management scope");
  }

  private serializeStay(stay: {
    id: string;
    hotelId: string;
    branchId: string;
    roomId: string;
    status: string;
    checkInAt: Date;
    checkOutAt: Date | null;
  }) {
    return {
      stay_id: stay.id,
      hotel_id: stay.hotelId,
      branch_id: stay.branchId,
      room_id: stay.roomId,
      status: stay.status,
      check_in_at: stay.checkInAt.toISOString(),
      check_out_at: stay.checkOutAt?.toISOString() ?? null,
    };
  }

  private serializeBinding(b: {
    id: string;
    stayId: string;
    roomId: string;
    hotelId: string;
    branchId: string;
    guestAccountId: string;
    guestLabel: string | null;
    status: string;
    writeEnabled: boolean;
    boundAt: Date;
    unboundAt: Date | null;
    revokeReason: string | null;
  }) {
    return {
      binding_id: b.id,
      stay_id: b.stayId,
      room_id: b.roomId,
      hotel_id: b.hotelId,
      branch_id: b.branchId,
      guest_account_id: b.guestAccountId,
      guest_label: b.guestLabel,
      status: b.status,
      write_enabled: b.writeEnabled,
      bound_at: b.boundAt.toISOString(),
      unbound_at: b.unboundAt?.toISOString() ?? null,
      revoke_reason: b.revokeReason,
    };
  }
}
