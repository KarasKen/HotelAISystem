import { Body, Controller, Get, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { appReleasePublishSchema, parseContract } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import type { Request, Response } from "express";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { openPackage, readPackage, savePackage } from "./app-package.store";

@Controller("v1/app")
export class AppReleaseController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("release")
  async check(@Query("platform") platform = "web", @Query("version") version = "0.0.0") {
    const latest = await this.prisma.appRelease.findFirst({
      where: { platform },
      orderBy: { publishedAt: "desc" },
    });
    if (!latest) {
      return {
        update_available: false,
        force: false,
        latest_version: version,
        notes: null,
        bundle_url: null,
        package_url: null,
        sha256: null,
        size_bytes: null,
      };
    }
    const stored = readPackage(latest.platform, latest.version);
    // 对外以安装包自己的版本为准。发布号写成 0.0.3、包里仍是 0.0.2 时，不能再提示更新。
    const offered = stored?.versionName || latest.version;
    const outdated = compareVersion(version, offered) < 0;
    const tooOld = compareVersion(version, latest.minVersion) < 0;
    const packageUrl = stored
      ? `/v1/app/package?platform=${encodeURIComponent(latest.platform)}&version=${encodeURIComponent(latest.version)}`
      : null;
    return {
      update_available: outdated || tooOld,
      force: tooOld || latest.force,
      latest_version: offered,
      min_version: latest.minVersion,
      notes: latest.notes,
      bundle_url: latest.bundleUrl,
      package_url: packageUrl ?? latest.bundleUrl,
      sha256: stored?.sha256 ?? null,
      size_bytes: stored?.size ?? null,
    };
  }

  @Get("package")
  download(@Query("platform") platform = "", @Query("version") version = "", @Res() res: Response) {
    this.sendPackage(platform, version, res);
  }

  /** 网页登录页的稳定下载地址：始终指向该端当前已发布的安装包。 */
  @Get("download")
  async downloadLatest(@Query("os") os = "", @Res() res: Response) {
    if (os === "ios") {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "iOS 版即将推出");
    }
    const platform = os === "android" ? "mobile" : os === "windows" ? "desktop" : "";
    if (!platform) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请选择安卓或 Windows");
    }
    const latest = await this.prisma.appRelease.findFirst({
      where: { platform },
      orderBy: { publishedAt: "desc" },
    });
    if (!latest) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "暂未发布安装包");
    }
    this.sendPackage(latest.platform, latest.version, res);
  }

  private sendPackage(platform: string, version: string, res: Response) {
    const file = openPackage(platform, version);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    res.setHeader("X-Checksum-Sha256", file.sha256);
    file.stream.pipe(res);
  }

  @Post("release/package")
  @UseGuards(AuthGuard)
  async upload(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("platform") platform = "",
    @Query("version") version = "",
    @Req() req: Request,
  ) {
    if (principal.role !== AccountRole.SYSTEM_ADMIN) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有系统管理员可以发布版本");
    }
    return savePackage(platform, version, req);
  }

  @Post("release")
  @UseGuards(AuthGuard)
  async publish(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    if (principal.role !== AccountRole.SYSTEM_ADMIN) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有系统管理员可以发布版本");
    }
    const input = parseContract(appReleasePublishSchema, body, "版本信息不完整");
    const stored = input.platform === "mobile" || input.platform === "desktop" ? readPackage(input.platform, input.version) : null;
    if ((input.platform === "mobile" || input.platform === "desktop") && !stored && !input.bundle_url) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先上传这个版本的安装包");
    }
    if (stored?.versionName && stored.versionName !== input.version) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        `安装包内部版本是 ${stored.versionName}，和填写的 ${input.version} 不一致`,
      );
    }
    const row = await this.prisma.appRelease.upsert({
      where: { platform_version: { platform: input.platform, version: input.version } },
      create: {
        platform: input.platform,
        version: input.version,
        minVersion: input.min_version,
        force: Boolean(input.force),
        notes: input.notes ?? null,
        bundleUrl: input.bundle_url ?? null,
      },
      update: {
        minVersion: input.min_version,
        force: Boolean(input.force),
        notes: input.notes ?? null,
        bundleUrl: input.bundle_url ?? null,
        publishedAt: new Date(),
      },
    });
    return { id: row.id, platform: row.platform, version: row.version };
  }
}

function compareVersion(a: string, b: string) {
  const pa = a.split(".").map((n) => Number(n) || 0);
  const pb = b.split(".").map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
