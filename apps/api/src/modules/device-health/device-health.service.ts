import { createHash, randomBytes } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

const OFFLINE_THRESHOLD_MS = 90_000;

@Injectable()
export class DeviceHealthService {
  private readonly logger = new Logger(DeviceHealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  async issueCredential(actor: AuthPrincipal, deviceId: string) {
    const device = await this.prisma.padDevice.findUnique({ where: { id: deviceId } });
    if (!device) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Device not found");
    }
    this.assertAdmin(actor, device.hotelId, device.branchId);
    const plaintext = randomBytes(24).toString("base64url");
    await this.prisma.padDevice.update({
      where: { id: deviceId },
      data: { credentialHash: this.hash(plaintext) },
    });
    await this.audit.append({
      actor,
      hotelOwnerId: device.hotelOwnerId,
      hotelId: device.hotelId,
      branchId: device.branchId,
      action: "device.credential.issue",
      targetType: "pad_device",
      targetId: deviceId,
    });
    return { device_id: deviceId, device_credential: plaintext };
  }

  async heartbeat(input: {
    hotel_id: string;
    device_id: string;
    device_credential: string;
    app_version?: string;
  }) {
    const device = await this.prisma.padDevice.findUnique({ where: { id: input.device_id } });
    if (!device || device.hotelId !== input.hotel_id) {
      await this.audit.append({
        hotelId: input.hotel_id,
        action: "device.heartbeat.rejected",
        targetType: "pad_device",
        targetId: input.device_id,
        afterSummary: { reason: "cross_hotel_or_missing" },
      });
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Device heartbeat rejected");
    }
    if (!device.credentialHash || device.credentialHash !== this.hash(input.device_credential)) {
      await this.audit.append({
        hotelOwnerId: device.hotelOwnerId,
        hotelId: device.hotelId,
        branchId: device.branchId,
        action: "device.heartbeat.rejected",
        targetType: "pad_device",
        targetId: device.id,
        afterSummary: { reason: "bad_credential" },
      });
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid device credential");
    }

    const wasOffline = device.onlineStatus !== "online";
    const now = new Date();
    // Heartbeat must NOT mutate room binding.
    const updated = await this.prisma.padDevice.update({
      where: { id: device.id },
      data: {
        lastHeartbeatAt: now,
        onlineStatus: "online",
        appVersion: input.app_version ?? device.appVersion,
      },
    });

    return {
      device_id: updated.id,
      hotel_id: updated.hotelId,
      room_id: updated.roomId,
      online_status: updated.onlineStatus,
      last_heartbeat_at: updated.lastHeartbeatAt?.toISOString() ?? null,
      app_version: updated.appVersion,
      recovered: wasOffline,
      event: wasOffline
        ? { type: "device.recovered", device_id: updated.id, at: now.toISOString() }
        : null,
    };
  }

  async getStatus(actor: AuthPrincipal, deviceId: string) {
    const device = await this.prisma.padDevice.findUnique({ where: { id: deviceId } });
    if (!device) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Device not found");
    }
    this.assertViewer(actor, device.hotelId, device.branchId);
    return this.serialize(device);
  }

  async listByBranch(actor: AuthPrincipal, hotelId: string, branchId: string) {
    this.assertViewer(actor, hotelId, branchId);
    const rows = await this.prisma.padDevice.findMany({
      where: { hotelId, branchId },
      orderBy: { displayName: "asc" },
    });
    return rows.map((d) => this.serialize(d));
  }

  /** Offline scan: threshold-only status flips; recovery does not spawn tasks. */
  async scanOffline() {
    const cutoff = new Date(Date.now() - OFFLINE_THRESHOLD_MS);
    const stale = await this.prisma.padDevice.findMany({
      where: {
        onlineStatus: "online",
        OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: cutoff } }],
      },
      take: 100,
    });

    const events: Array<{ type: string; device_id: string; at: string }> = [];
    for (const device of stale) {
      await this.prisma.padDevice.update({
        where: { id: device.id },
        data: { onlineStatus: "offline" },
      });
      events.push({
        type: "device.offline",
        device_id: device.id,
        at: new Date().toISOString(),
      });
      this.logger.log(`device offline: ${device.id}`);
    }
    return { flipped: events.length, events };
  }

  private serialize(device: {
    id: string;
    hotelId: string;
    branchId: string;
    roomId: string | null;
    onlineStatus: string;
    lastHeartbeatAt: Date | null;
    appVersion: string | null;
    displayName: string;
  }) {
    return {
      device_id: device.id,
      hotel_id: device.hotelId,
      branch_id: device.branchId,
      room_id: device.roomId,
      display_name: device.displayName,
      online_status: device.onlineStatus,
      last_heartbeat_at: device.lastHeartbeatAt?.toISOString() ?? null,
      app_version: device.appVersion,
    };
  }

  private assertAdmin(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (actor.role === AccountRole.HOTEL_OWNER || actor.role === AccountRole.SYSTEM_ADMIN) return;
    if (actor.role === AccountRole.BRANCH_ADMIN && actor.hotel_id === hotelId && actor.branch_id === branchId) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot issue device credential");
  }

  private assertViewer(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (
      actor.role === AccountRole.HOTEL_OWNER ||
      actor.role === AccountRole.SYSTEM_ADMIN ||
      actor.role === AccountRole.OPS_ADMIN
    ) {
      return;
    }
    if (actor.hotel_id === hotelId && (!actor.branch_id || actor.branch_id === branchId)) return;
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot view device status");
  }
}
