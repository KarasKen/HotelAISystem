import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { OrganizationService } from "./organization.service";

@Controller("v1/organization")
@UseGuards(AuthGuard)
export class OrganizationController {
  constructor(private readonly org: OrganizationService) {}

  @Get("platform-accounts")
  listPlatformAccounts(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.org.listPlatformAccounts(principal);
  }

  @Get("hotel-accounts")
  listHotelAccounts(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.org.listHotelAccounts(principal);
  }

  @Post("platform-accounts")
  createPlatformAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      display_name: string;
      login_name: string;
      password: string;
      role: string;
    },
  ) {
    return this.org.createPlatformAccount(principal, body);
  }

  @Post("platform-accounts/:id/reset-password")
  resetPlatformAccountPassword(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { password: string },
  ) {
    return this.org.resetPlatformAccountPassword(principal, id, body.password);
  }

  @Post("platform-accounts/:id/reset-login")
  resetPlatformAccountLogin(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { login_name: string },
  ) {
    return this.org.resetPlatformAccountLogin(principal, id, body.login_name);
  }

  @Delete("platform-accounts/:id")
  deletePlatformAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
  ) {
    return this.org.deletePlatformAccount(principal, id);
  }

  @Post("hotel-owners")
  createHotelOwner(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      display_name: string;
      login_name: string;
      password: string;
      hotel_display_name: string;
    },
  ) {
    return this.org.createHotelOwner(principal, body);
  }

  @Get("hotel-profile")
  listHotelProfile(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.org.listHotelProfile(principal);
  }

  @Put("hotel-profile")
  updateHotelProfile(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id?: string;
      public_hotel_id?: string;
      display_name?: string;
      hotel_display_name?: string;
    },
  ) {
    return this.org.updateHotelProfile(principal, body);
  }

  @Post("branches")
  createBranch(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { hotel_id: string; display_name: string; timezone?: string },
  ) {
    return this.org.createBranch(principal, body);
  }

  @Get("branches")
  listBranches(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId: string,
  ) {
    return this.org.listBranches(principal, hotelId);
  }

  @Post("accounts")
  createAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      display_name: string;
      login_name: string;
      password: string;
      role: string;
      hotel_id: string;
      branch_id?: string | null;
      branch_display_name?: string;
      branch_timezone?: string;
      department_id?: string | null;
      voice_speaker?: string | null;
      /** AI 用途：room | front_desk | broadcast */
      ai_kind?: string | null;
      /** AI 人设（所有 AI 必填） */
      age?: number | string | null;
      gender?: string | null;
      height_cm?: number | string | null;
      personality?: string | null;
      /** 客房 AI 必填：房间号 */
      room_number?: string | null;
      /** 已生成的形象 id（可空） */
      avatar_id?: string | null;
    },
  ) {
    return this.org.createAccount(principal, body);
  }

  @Get("accounts")
  listAccounts(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("hotel_id") hotelId?: string,
    @Query("branch_id") branchId?: string,
    @Query("role") role?: string,
  ) {
    return this.org.listAccounts(principal, {
      hotel_id: hotelId,
      branch_id: branchId,
      role,
    });
  }

  @Get("accounts/:id")
  getAccount(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.org.getAccount(principal, id);
  }

  @Post("accounts/:id/disable")
  disableAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { reason?: string },
  ) {
    return this.org.disableAccount(principal, id, body?.reason);
  }

  @Post("accounts/:id/reset-password")
  resetAccountPassword(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { password: string },
  ) {
    return this.org.resetHotelAccountPassword(principal, id, body.password);
  }

  /** 编辑 AI 账号：名称 / 音色 / 人设 / 房间号 */
  @Post("accounts/:id/ai-profile")
  updateAiAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body()
    body: {
      display_name?: string | null;
      voice_speaker?: string | null;
      age?: number | string | null;
      gender?: string | null;
      height_cm?: number | string | null;
      personality?: string | null;
      room_number?: string | null;
      avatar_id?: string | null;
    },
  ) {
    return this.org.updateAiAccount(principal, id, body ?? {});
  }

  @Post("accounts/:id/reset-credentials")
  resetAccountCredentials(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { login_name: string; password: string },
  ) {
    return this.org.resetHotelAccountCredentials(principal, id, body);
  }

  @Post("accounts/:id/delete")
  deleteAccount(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { confirm_cascade?: boolean },
  ) {
    return this.org.deleteHotelAccount(principal, id, body?.confirm_cascade === true);
  }

  /** 老板设置副总管辖分店（勾选即归属该副总，可从其他副总移交过来） */
  @Put("accounts/:id/managed-branches")
  setVpManagedBranches(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { branch_ids: string[] },
  ) {
    return this.org.setVpManagedBranches(principal, id, body ?? { branch_ids: [] });
  }

  /** 老板把单个分店划给副总（经理=分店） */
  @Put("branches/:id/managed-by")
  setBranchManagedBy(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { managed_by_account_id: string | null },
  ) {
    return this.org.setBranchManagedBy(principal, id, body ?? { managed_by_account_id: null });
  }
}
