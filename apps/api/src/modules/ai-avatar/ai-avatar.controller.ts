import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { AiAvatarService, type GenerateAvatarInput } from "./ai-avatar.service";

@Controller("v1/organization/ai-avatars")
@UseGuards(AuthGuard)
export class AiAvatarController {
  constructor(private readonly avatars: AiAvatarService) {}

  /** 生成形象（调用生图模型，会产生费用）；缺的人设项自动补全，房间号不参与 */
  @Post("generate")
  generate(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: GenerateAvatarInput) {
    return this.avatars.generate(principal, body ?? {});
  }

  @Get(":id")
  get(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Query("variant") variant?: string,
  ) {
    return this.avatars.getDataUrl(principal, id, variant === "icon" ? "icon" : "portrait");
  }
}

/** 所有账号通用的头像接口：批量取头像、真人账号的自助上传 */
@Controller("v1")
@UseGuards(AuthGuard)
export class AccountAvatarController {
  constructor(private readonly avatars: AiAvatarService) {}

  /** 批量取头像小图（聊天 / 通讯录列表用），同酒店范围内 */
  @Post("avatars/icons")
  icons(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: { avatar_ids?: string[] }) {
    return this.avatars.batchIcons(principal, body?.avatar_ids ?? []);
  }

  @Get("account/avatar")
  mine(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.avatars.getMyAvatar(principal);
  }

  /** 上传自己的头像（前端先压到 512 以内；服务端裁成 256 方形） */
  @Post("account/avatar")
  upload(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: { data_url?: string }) {
    return this.avatars.uploadMyAvatar(principal, body?.data_url ?? "");
  }

  @Post("account/avatar/clear")
  clear(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.avatars.clearMyAvatar(principal);
  }
}
