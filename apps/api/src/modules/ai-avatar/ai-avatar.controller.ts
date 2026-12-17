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
  get(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.avatars.getDataUrl(principal, id);
  }
}
