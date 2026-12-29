import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AccountStatus, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class RoomDeviceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  async importRooms(actor: AuthPrincipal, input: {
    hotel_id: string;
    branch_id: string;
    rooms: Array<{ room_number: string; display_name?: string }>;
  }) {
    await this.assertBranchManage(actor, input.hotel_id, input.branch_id);
    const hotel = await this.requireHotel(input.hotel_id);

    const created = await this.prisma.$transaction(async (tx) => {
      const rows = [];
      for (const room of input.rooms) {
        rows.push(
          await tx.room.create({
            data: {
              hotelOwnerId: hotel.hotelOwnerId,
              hotelId: hotel.id,
              branchId: input.branch_id,
              roomNumber: room.room_number,
              displayName: room.display_name ?? room.room_number,
              status: AccountStatus.ACTIVE,
            },
          }),
        );
      }
      return rows;
    });

    return {
      items: created.map((r) => ({
        id: r.id,
        hotel_id: r.hotelId,
        branch_id: r.branchId,
        room_number: r.roomNumber,
        display_name: r.displayName,
      })),
    };
  }

  async registerPad(actor: AuthPrincipal, input: {
    hotel_id: string;
    branch_id: string;
    device_code: string;
    display_name: string;
  }) {
    await this.assertBranchManage(actor, input.hotel_id, input.branch_id);
    const hotel = await this.requireHotel(input.hotel_id);
    const device = await this.prisma.padDevice.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        branchId: input.branch_id,
        deviceCode: input.device_code,
        displayName: input.display_name,
        status: AccountStatus.ACTIVE,
      },
    });
    return this.padDto(device);
  }

  async bindPad(actor: AuthPrincipal, input: {
    pad_device_id: string;
    room_id: string;
  }) {
    const device = await this.prisma.padDevice.findUnique({ where: { id: input.pad_device_id } });
    if (!device) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Pad not found");
    const room = await this.prisma.room.findUnique({ where: { id: input.room_id } });
    if (!room) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Room not found");
    if (device.hotelId !== room.hotelId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-hotel bind denied");
    }
    await this.assertBranchManage(actor, device.hotelId, device.branchId);

    // Enforce one active pad per room
    const existingOnRoom = await this.prisma.padDevice.findFirst({
      where: { roomId: room.id, unboundAt: null, id: { not: device.id } },
    });
    if (existingOnRoom) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Room already has an active pad binding");
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      if (device.roomId && device.unboundAt === null) {
        await tx.padBindingHistory.create({
          data: {
            hotelOwnerId: device.hotelOwnerId,
            hotelId: device.hotelId,
            branchId: device.branchId,
            padDeviceId: device.id,
            roomId: device.roomId,
            action: "unbind",
            boundAt: device.boundAt,
            unboundAt: now,
          },
        });
      }
      const next = await tx.padDevice.update({
        where: { id: device.id },
        data: { roomId: room.id, boundAt: now, unboundAt: null },
      });
      await tx.padBindingHistory.create({
        data: {
          hotelOwnerId: device.hotelOwnerId,
          hotelId: device.hotelId,
          branchId: device.branchId,
          padDeviceId: device.id,
          roomId: room.id,
          action: "bind",
          boundAt: now,
        },
      });
      return next;
    });

    await this.audit.append({
      actor,
      hotelOwnerId: device.hotelOwnerId,
      hotelId: device.hotelId,
      branchId: device.branchId,
      action: AuditActions.ROOM_DEVICE_BIND,
      targetType: "PadDevice",
      targetId: device.id,
      afterSummary: { room_id: room.id },
    });

    return this.padDto(updated);
  }

  async unbindPad(actor: AuthPrincipal, padDeviceId: string) {
    const device = await this.prisma.padDevice.findUnique({ where: { id: padDeviceId } });
    if (!device) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Pad not found");
    await this.assertBranchManage(actor, device.hotelId, device.branchId);
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.padBindingHistory.create({
        data: {
          hotelOwnerId: device.hotelOwnerId,
          hotelId: device.hotelId,
          branchId: device.branchId,
          padDeviceId: device.id,
          roomId: device.roomId,
          action: "unbind",
          boundAt: device.boundAt,
          unboundAt: now,
        },
      });
      return tx.padDevice.update({
        where: { id: device.id },
        data: { roomId: null, unboundAt: now },
      });
    });
    await this.audit.append({
      actor,
      hotelOwnerId: device.hotelOwnerId,
      hotelId: device.hotelId,
      branchId: device.branchId,
      action: AuditActions.ROOM_DEVICE_BIND,
      targetType: "PadDevice",
      targetId: device.id,
      reason: "unbind",
    });
    return this.padDto(updated);
  }

  async createAiInstance(actor: AuthPrincipal, input: {
    hotel_id: string;
    branch_id: string;
    display_name: string;
    persona_version_id?: string | null;
    knowledge_version_id?: string | null;
    skill_version_id?: string | null;
  }) {
    await this.assertBranchManage(actor, input.hotel_id, input.branch_id);
    if (actor.role === AccountRole.BRANCH_ADMIN && actor.branch_id !== input.branch_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-branch AI create denied");
    }
    const hotel = await this.requireHotel(input.hotel_id);
    const createdByAdminId =
      actor.role === AccountRole.BRANCH_ADMIN
        ? actor.account_id
        : actor.account_id;

    const ai = await this.prisma.aIInstance.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        branchId: input.branch_id,
        displayName: input.display_name,
        role: AccountRole.AI,
        createdByAdminId,
        personaVersionId: input.persona_version_id ?? null,
        knowledgeVersionId: input.knowledge_version_id ?? null,
        skillVersionId: input.skill_version_id ?? null,
        status: AccountStatus.ACTIVE,
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: ai.hotelOwnerId,
      hotelId: ai.hotelId,
      branchId: ai.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "AIInstance",
      targetId: ai.id,
      afterSummary: {
        created_by_admin_id: ai.createdByAdminId,
        persona_version_id: ai.personaVersionId,
      },
    });

    return this.aiDto(ai);
  }

  async bindAiToRoom(actor: AuthPrincipal, input: {
    ai_instance_id: string;
    room_id: string;
  }) {
    const ai = await this.prisma.aIInstance.findUnique({ where: { id: input.ai_instance_id } });
    if (!ai) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "AI not found");
    const room = await this.prisma.room.findUnique({ where: { id: input.room_id } });
    if (!room) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Room not found");
    if (ai.hotelId !== room.hotelId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-hotel AI bind denied");
    }
    await this.assertBranchManage(actor, ai.hotelId, ai.branchId);
    if (actor.role === AccountRole.BRANCH_ADMIN && ai.createdByAdminId !== actor.account_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "AI creator scope mismatch");
    }

    const existing = await this.prisma.aIInstance.findFirst({
      where: { roomId: room.id, id: { not: ai.id }, status: AccountStatus.ACTIVE },
    });
    if (existing) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Room already has an active AI");
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      if (ai.roomId) {
        await tx.aiBindingHistory.create({
          data: {
            hotelOwnerId: ai.hotelOwnerId,
            hotelId: ai.hotelId,
            branchId: ai.branchId,
            aiInstanceId: ai.id,
            roomId: ai.roomId,
            action: "unbind",
            unboundAt: now,
          },
        });
      }
      const next = await tx.aIInstance.update({
        where: { id: ai.id },
        data: { roomId: room.id },
      });
      await tx.aiBindingHistory.create({
        data: {
          hotelOwnerId: ai.hotelOwnerId,
          hotelId: ai.hotelId,
          branchId: ai.branchId,
          aiInstanceId: ai.id,
          roomId: room.id,
          action: "bind",
          boundAt: now,
        },
      });
      return next;
    });

    await this.audit.append({
      actor,
      hotelOwnerId: ai.hotelOwnerId,
      hotelId: ai.hotelId,
      branchId: ai.branchId,
      action: AuditActions.ROOM_DEVICE_BIND,
      targetType: "AIInstance",
      targetId: ai.id,
      afterSummary: { room_id: room.id },
    });

    return this.aiDto(updated);
  }

  async getRoomMapping(actor: AuthPrincipal, roomId: string) {
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Room not found");
    await this.assertBranchView(actor, room.hotelId, room.branchId);

    const [pad, ai, padHistory, aiHistory] = await Promise.all([
      this.prisma.padDevice.findFirst({ where: { roomId, unboundAt: null } }),
      this.prisma.aIInstance.findFirst({ where: { roomId, status: AccountStatus.ACTIVE } }),
      this.prisma.padBindingHistory.findMany({
        where: { roomId, hotelId: room.hotelId },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      this.prisma.aiBindingHistory.findMany({
        where: { roomId, hotelId: room.hotelId },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return {
      room: {
        id: room.id,
        hotel_id: room.hotelId,
        branch_id: room.branchId,
        room_number: room.roomNumber,
        display_name: room.displayName,
      },
      pad: pad ? this.padDto(pad) : null,
      ai: ai ? this.aiDto(ai) : null,
      history: {
        pad: padHistory,
        ai: aiHistory,
      },
    };
  }

  private async requireHotel(hotelId: string) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    return hotel;
  }

  private async assertBranchManage(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER) {
      const hotel = await this.requireHotel(hotelId);
      if (actor.hotel_owner_id !== hotel.hotelOwnerId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-owner denied");
      }
      return;
    }
    if (actor.role === AccountRole.HOTEL_VP) {
      const hotel = await this.requireHotel(hotelId);
      if (actor.hotel_owner_id !== hotel.hotelOwnerId || actor.hotel_id !== hotelId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-owner denied");
      }
      if (!(actor.managed_branch_ids ?? []).includes(branchId)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能管理管辖分店的房间与设备");
      }
      return;
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (actor.hotel_id !== hotelId || actor.branch_id !== branchId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Branch scope denied");
      }
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot manage room devices");
  }

  private async assertBranchView(actor: AuthPrincipal, hotelId: string, branchId: string) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER) {
      const hotel = await this.requireHotel(hotelId);
      if (actor.hotel_owner_id === hotel.hotelOwnerId) return;
    }
    if (actor.role === AccountRole.HOTEL_VP) {
      const hotel = await this.requireHotel(hotelId);
      if (
        actor.hotel_owner_id === hotel.hotelOwnerId &&
        actor.hotel_id === hotelId &&
        (actor.managed_branch_ids ?? []).includes(branchId)
      ) {
        return;
      }
    }
    if (actor.hotel_id === hotelId && actor.branch_id === branchId) return;
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot view room mapping");
  }

  private padDto(device: {
    id: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string;
    displayName: string;
    deviceCode: string;
    roomId: string | null;
    boundAt: Date | null;
    unboundAt: Date | null;
  }) {
    return {
      id: device.id,
      hotel_owner_id: device.hotelOwnerId,
      hotel_id: device.hotelId,
      branch_id: device.branchId,
      display_name: device.displayName,
      device_code: device.deviceCode,
      room_id: device.roomId,
      bound_at: device.boundAt?.toISOString() ?? null,
      unbound_at: device.unboundAt?.toISOString() ?? null,
    };
  }

  private aiDto(ai: {
    id: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string;
    displayName: string;
    createdByAdminId: string;
    roomId: string | null;
    personaVersionId: string | null;
    knowledgeVersionId: string | null;
    skillVersionId: string | null;
    status: string;
  }) {
    return {
      id: ai.id,
      hotel_owner_id: ai.hotelOwnerId,
      hotel_id: ai.hotelId,
      branch_id: ai.branchId,
      display_name: ai.displayName,
      created_by_admin_id: ai.createdByAdminId,
      room_id: ai.roomId,
      persona_version_id: ai.personaVersionId,
      knowledge_version_id: ai.knowledgeVersionId,
      skill_version_id: ai.skillVersionId,
      status: ai.status,
      role: AccountRole.AI,
    };
  }
}
