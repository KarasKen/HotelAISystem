import { Body, Controller, Delete, Get, Param, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { ArchiveService } from "./archive.service";

@Controller("v1/archive")
@UseGuards(AuthGuard)
export class ArchiveController {
  constructor(private readonly archive: ArchiveService) {}

  @Get("recycle-bin")
  recycleBin(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId?: string,
    @Query("branch_id") branchId?: string,
    @Query("room_id") roomId?: string,
    @Query("stay_id") stayId?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.archive.listRecycleBin(principal, {
      hotel_id: hotelId,
      branch_id: branchId,
      room_id: roomId,
      stay_id: stayId,
      cursor,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Get("recycle-bin/conversations/:id")
  recycledConversation(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
  ) {
    return this.archive.getRecycledConversation(principal, id);
  }

  @Get("completed")
  completed(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId?: string,
    @Query("branch_id") branchId?: string,
    @Query("room_id") roomId?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.archive.listCompletedLibrary(principal, {
      hotel_id: hotelId,
      branch_id: branchId,
      room_id: roomId,
      cursor,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Delete("completed")
  purgeCompleted(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      task_ids?: string[];
      hotel_id?: string;
      branch_id?: string;
    },
  ) {
    return this.archive.purgeCompletedLibrary(principal, body ?? {});
  }
}
