import { Controller, Get, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import type { Request, Response } from "express";
import { PersistenceError } from "../../common/persistence/errors";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { readIconFile, readIconMeta, saveIcon } from "./app-icon.store";

function canManageIcon(role: string) {
  return role === AccountRole.SYSTEM_ADMIN || role === AccountRole.OPS_ADMIN;
}

@Controller("v1/app")
export class AppIconController {
  @Get("icon/meta")
  meta() {
    const stored = readIconMeta();
    if (!stored) {
      return { available: false, version: null, updated_at: null, icon_url: null };
    }
    return {
      available: true,
      version: stored.version,
      updated_at: stored.updatedAt,
      icon_url: `/v1/app/icon?v=${encodeURIComponent(stored.version)}`,
    };
  }

  @Get("icon")
  download(@Res() res: Response) {
    const stored = readIconFile();
    if (!stored) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "还没有上传 App 图标");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Length", String(stored.bytes.length));
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Icon-Version", stored.meta.version);
    res.end(stored.bytes);
  }

  @Post("icon")
  @UseGuards(AuthGuard)
  async upload(@CurrentPrincipal() principal: AuthPrincipal, @Req() req: Request) {
    if (!canManageIcon(principal.role)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有系统管理员和运营管理员可以更换 App 图标");
    }
    const stored = await saveIcon(req);
    return {
      available: true,
      version: stored.version,
      updated_at: stored.updatedAt,
      icon_url: `/v1/app/icon?v=${encodeURIComponent(stored.version)}`,
    };
  }
}
