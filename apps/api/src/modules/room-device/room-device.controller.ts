import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { RoomDeviceService } from "./room-device.service";

@Controller("v1/room-devices")
@UseGuards(AuthGuard)
export class RoomDeviceController {
  constructor(private readonly rooms: RoomDeviceService) {}

  @Post("rooms/import")
  importRooms(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      rooms: Array<{ room_number: string; display_name?: string }>;
    },
  ) {
    return this.rooms.importRooms(principal, body);
  }

  @Post("pads")
  registerPad(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      device_code: string;
      display_name: string;
    },
  ) {
    return this.rooms.registerPad(principal, body);
  }

  @Post("pads/bind")
  bindPad(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { pad_device_id: string; room_id: string },
  ) {
    return this.rooms.bindPad(principal, body);
  }

  @Post("pads/:id/unbind")
  unbindPad(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.rooms.unbindPad(principal, id);
  }

  @Post("ai-instances")
  createAi(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      display_name: string;
      persona_version_id?: string | null;
      knowledge_version_id?: string | null;
      skill_version_id?: string | null;
    },
  ) {
    return this.rooms.createAiInstance(principal, body);
  }

  @Post("ai-instances/bind")
  bindAi(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { ai_instance_id: string; room_id: string },
  ) {
    return this.rooms.bindAiToRoom(principal, body);
  }

  @Get("rooms/:id/mapping")
  mapping(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.rooms.getRoomMapping(principal, id);
  }
}
