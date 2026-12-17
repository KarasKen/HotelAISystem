import { Injectable, Logger } from "@nestjs/common";
import type { AiAvatar } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { LlmSettingsService } from "../llm/llm-settings.service";
import { AvatarRulesService } from "../system-settings/avatar-rules.service";
import { PrismaService } from "../../prisma/prisma.service";
import { processAvatarImage } from "./ai-avatar.image";
import {
  buildCharacterDescription,
  completeProfile,
  type AiKindId,
  type AvatarProfileInput,
} from "./ai-avatar.profile";

const GENERATE_TIMEOUT_MS = 120_000;
/** 生图要花钱：同一个账号每小时最多生成这么多张，防止误点 / 脚本刷 */
const MAX_PER_HOUR = 20;
const ORPHAN_TTL_MS = 24 * 3600_000;

export type GenerateAvatarInput = AvatarProfileInput & {
  ai_kind?: string | null;
  /** 用户对形象的文字描述（可空） */
  description?: string | null;
};

function sniffImage(buf: Buffer): { mime: string; width: number | null; height: number | null } {
  // PNG
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { mime: "image/png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG：扫描到 SOF 段读尺寸
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1] as number;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: "image/jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return { mime: "image/jpeg", width: null, height: null };
  }
  // WebP
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", width: null, height: null };
  }
  return { mime: "image/png", width: null, height: null };
}

function normalizeKind(raw: string | null | undefined): AiKindId {
  return raw === "front_desk" || raw === "broadcast" ? raw : "room";
}

/** AI 账号形象：生成（调用生图模型）、读取、绑定到 AI 实例 */
@Injectable()
export class AiAvatarService {
  private readonly logger = new Logger(AiAvatarService.name);
  private readonly recent = new Map<string, number[]>();
  private readonly inFlight = new Set<string>();
  private readonly upgrading = new Map<string, Promise<AiAvatar | null>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rules: AvatarRulesService,
    private readonly llmSettings: LlmSettingsService,
  ) {}

  private assertCanManage(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.HOTEL_OWNER && actor.role !== AccountRole.BRANCH_ADMIN) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板或经理可以生成 AI 形象");
    }
    if (!actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先选择酒店");
    }
  }

  private takeQuota(accountId: string) {
    const now = Date.now();
    const list = (this.recent.get(accountId) ?? []).filter((t) => now - t < 3600_000);
    if (list.length >= MAX_PER_HOUR) {
      throw new PersistenceError(
        ErrorReasonCode.RATE_LIMITED,
        `形象生成太频繁了（每小时最多 ${MAX_PER_HOUR} 次），请稍后再试`,
      );
    }
    list.push(now);
    this.recent.set(accountId, list);
  }

  /** 把上游报错翻成人话；原文放进 details 方便排查（不含密钥） */
  private upstreamError(status: number, body: string): PersistenceError {
    let message = "";
    try {
      const json = JSON.parse(body) as { error?: { message?: string; code?: string } };
      message = json.error?.message?.trim() ?? "";
    } catch {
      /* 非 JSON，忽略 */
    }
    const lower = message.toLowerCase();
    let hint = "生图模型暂时不可用，请稍后重试";
    if (status === 401 || status === 403) {
      hint = "生图模型鉴权失败，请管理员检查火山方舟 API Key 和图片接入点权限";
    } else if (status === 429) {
      hint = "生图模型请求太频繁或额度不足，请稍后再试";
    } else if (/size|pixel|resolution/.test(lower)) {
      hint = "生图模型不接受当前画布尺寸，请管理员在「形象生成规矩」里调整画布宽高";
    } else if (/sensitive|moderation|violat|policy/.test(lower)) {
      hint = "描述内容没有通过生图模型的内容审核，请换一种说法";
    } else if (status >= 400 && status < 500 && message) {
      hint = `生图模型拒绝了这次请求：${message.slice(0, 120)}`;
    }
    this.logger.warn(`image generation failed: HTTP ${status} ${message.slice(0, 200)}`);
    return new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, hint, {
      upstream_status: status,
    });
  }

  private async callImageModel(prompt: string, width: number, height: number): Promise<Buffer> {
    const creds = await this.llmSettings.resolveVolcanoImageCredentials();
    if (!creds) {
      throw new PersistenceError(
        ErrorReasonCode.DEPENDENCY_UNAVAILABLE,
        "还没有配置生图接入点，请联系系统管理员在「大模型」里填写「系统端 · 图片/数字人形象」接入点",
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GENERATE_TIMEOUT_MS);
    try {
      const res = await fetch(`${creds.baseUrl}/images/generations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${creds.apiKey}`,
        },
        body: JSON.stringify({
          model: creds.endpoint,
          prompt,
          size: `${width}x${height}`,
          response_format: "b64_json",
          watermark: false,
        }),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) throw this.upstreamError(res.status, text);
      let json: { data?: Array<{ b64_json?: string; url?: string }> };
      try {
        json = JSON.parse(text) as typeof json;
      } catch {
        throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "生图模型返回内容无法解析");
      }
      const item = json.data?.[0];
      if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
      if (item?.url) {
        const img = await fetch(item.url, { signal: controller.signal });
        if (!img.ok) {
          throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "下载生成的图片失败");
        }
        return Buffer.from(await img.arrayBuffer());
      }
      throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "生图模型没有返回图片");
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "生图超时，请稍后重试");
      }
      this.logger.warn(`image generation error: ${error instanceof Error ? error.message : "unknown"}`);
      throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "连接生图模型失败，请稍后重试");
    } finally {
      clearTimeout(timer);
    }
  }

  /** 清掉没有被任何 AI 用上、且超过一天的形象 */
  private async purgeOrphans() {
    try {
      await this.prisma.aiAvatar.deleteMany({
        where: {
          createdAt: { lt: new Date(Date.now() - ORPHAN_TTL_MS) },
          instances: { none: {} },
        },
      });
    } catch (error) {
      this.logger.warn(`purge orphan avatars failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }

  /**
   * 生成形象：补全缺项 → 总规矩 + 角色设定拼提示词 → 调生图模型 → 存成「未绑定」形象。
   * 返回补全后的人设（前端只回填用户没填的项）和图片预览。
   */
  async generate(actor: AuthPrincipal, input: GenerateAvatarInput) {
    this.assertCanManage(actor);
    const description = (input.description ?? "").trim();
    if (description.length > 500) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "形象描述不能超过 500 字");
    }
    if (this.inFlight.has(actor.account_id)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "上一张形象还在生成中，请稍等");
    }
    const kind = normalizeKind(input.ai_kind);
    const { profile, filled } = completeProfile(input, description);
    const character = buildCharacterDescription(kind, profile, description);
    const { prompt, width, height } = await this.rules.buildPrompt(character, "front");

    this.takeQuota(actor.account_id);
    this.inFlight.add(actor.account_id);
    let bytes: Buffer;
    try {
      bytes = await this.callImageModel(prompt, width, height);
    } finally {
      this.inFlight.delete(actor.account_id);
    }
    // 去白底 → 透明 PNG 胸像；同时裁出头像。处理失败时不丢图：退回原图、不带头像
    let portrait: Buffer = bytes;
    let icon: Buffer | null = null;
    let meta = sniffImage(bytes);
    try {
      const processed = await processAvatarImage(bytes);
      portrait = processed.portrait;
      icon = processed.icon;
      meta = { mime: "image/png", width: processed.width, height: processed.height };
    } catch (error) {
      this.logger.warn(`avatar post-process failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
    const row = await this.prisma.aiAvatar.create({
      data: {
        hotelId: actor.hotel_id as string,
        createdByAccountId: actor.account_id,
        mime: meta.mime,
        data: new Uint8Array(portrait),
        iconData: icon ? new Uint8Array(icon) : null,
        width: meta.width,
        height: meta.height,
        description: character,
      },
    });
    void this.purgeOrphans();
    await this.audit.append({
      actor,
      action: AuditActions.SENSITIVE_ACCESS,
      targetType: "ai_avatar",
      targetId: row.id,
      afterSummary: {
        purpose: "ai.avatar.generate",
        kind,
        canvas: `${width}x${height}`,
        auto_filled: filled,
      },
    });
    return {
      avatar_id: row.id,
      data_url: `data:${row.mime};base64,${portrait.toString("base64")}`,
      icon_url: icon ? `data:image/png;base64,${icon.toString("base64")}` : null,
      width: row.width,
      height: row.height,
      profile,
      filled,
    };
  }

  /** 读取一张形象（仅同酒店）。variant=icon 只取头像（小图，列表 / 气泡用） */
  async getDataUrl(actor: AuthPrincipal, avatarId: string, variant: "portrait" | "icon" = "portrait") {
    let row = await this.prisma.aiAvatar.findUnique({ where: { id: avatarId } });
    if (!row || (actor.hotel_id && row.hotelId !== actor.hotel_id)) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "形象不存在");
    }
    if (!row.iconData) row = (await this.upgradeLegacy(row.id)) ?? row;
    const useIcon = variant === "icon" && row.iconData;
    const bytes = Buffer.from(useIcon ? (row.iconData as Uint8Array) : row.data);
    return {
      avatar_id: row.id,
      variant: useIcon ? "icon" : "portrait",
      data_url: `data:${useIcon ? "image/png" : row.mime};base64,${bytes.toString("base64")}`,
      width: useIcon ? 256 : row.width,
      height: useIcon ? 256 : row.height,
    };
  }

  /**
   * 旧版形象（全身 + 白底，没有头像）：第一次被读取时自动转成「透明底胸像 + 头像」并写回，
   * 不用重新生成，也不再花钱。同一张图并发读取时只处理一次。
   */
  private upgradeLegacy(avatarId: string) {
    let job = this.upgrading.get(avatarId);
    if (!job) {
      job = (async () => {
        const row = await this.prisma.aiAvatar.findUnique({ where: { id: avatarId } });
        if (!row || row.iconData) return row;
        try {
          const done = await processAvatarImage(Buffer.from(row.data));
          return await this.prisma.aiAvatar.update({
            where: { id: avatarId },
            data: {
              mime: "image/png",
              data: new Uint8Array(done.portrait),
              iconData: new Uint8Array(done.icon),
              width: done.width,
              height: done.height,
            },
          });
        } catch (error) {
          this.logger.warn(`legacy avatar upgrade failed: ${error instanceof Error ? error.message : "unknown"}`);
          return row;
        }
      })().finally(() => this.upgrading.delete(avatarId));
      this.upgrading.set(avatarId, job);
    }
    return job;
  }

  /** 保存 AI 账号时校验要绑定的形象：必须存在且属于该酒店 */
  async assertBindable(hotelId: string, avatarId: string) {
    const row = await this.prisma.aiAvatar.findUnique({
      where: { id: avatarId },
      select: { hotelId: true },
    });
    if (!row || row.hotelId !== hotelId) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "形象不存在或已过期，请重新生成");
    }
  }

  /** 换了新形象后，旧的如果没人用了就删掉 */
  async deleteIfUnused(avatarId: string | null | undefined) {
    if (!avatarId) return;
    await this.prisma.aiAvatar.deleteMany({
      where: { id: avatarId, instances: { none: {} } },
    });
  }
}
