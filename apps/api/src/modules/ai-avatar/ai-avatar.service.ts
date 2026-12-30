import { Injectable, Logger } from "@nestjs/common";
import type { AiAvatar } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { LlmSettingsService } from "../llm/llm-settings.service";
import { AvatarRulesService } from "../system-settings/avatar-rules.service";
import { PrismaService } from "../../prisma/prisma.service";
import { makeUploadedIcon, processAvatarImage } from "./ai-avatar.image";
import {
  ANIM_MIME,
  IDLE_KEYFRAMES,
  SPEAKING_KEYFRAMES,
  animCanvas,
  encodeAnimWebp,
  flattenOnWhite,
  idleTimeline,
  matteAnimFrame,
  resizePortraitFrame,
  speakingTimeline,
  type AnimKind,
} from "./ai-avatar.anim";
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
  /** 动画生成进度：POST 仍等到做完，进行中可供页面轮询 */
  private readonly animJobs = new Map<
    string,
    {
      kind: AnimKind;
      status: "running" | "done" | "failed";
      step: number;
      total: number;
      message: string;
      error: string;
    }
  >();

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

  private async callImageModel(
    prompt: string,
    width: number,
    height: number,
    referencePng?: Buffer,
  ): Promise<Buffer> {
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
      const payload: Record<string, unknown> = {
        model: creds.endpoint,
        prompt,
        size: `${width}x${height}`,
        response_format: "b64_json",
        watermark: false,
      };
      if (referencePng) {
        payload.image = `data:image/png;base64,${referencePng.toString("base64")}`;
      }
      const res = await fetch(`${creds.baseUrl}/images/generations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${creds.apiKey}`,
        },
        body: JSON.stringify(payload),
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
          accounts: { none: {} },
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
      has_idle: false,
      has_speaking: false,
      idle_rev: 0,
      speaking_rev: 0,
      profile,
      filled,
    };
  }

  /** 读取一张形象（仅同酒店）。variant=icon 只取头像；idle / speaking 取对应循环动画；meta 只回动画版本 */
  async getDataUrl(
    actor: AuthPrincipal,
    avatarId: string,
    variant: "portrait" | "icon" | "idle" | "speaking" | "meta" = "portrait",
  ) {
    let row = await this.prisma.aiAvatar.findUnique({ where: { id: avatarId } });
    if (!row || (actor.hotel_id && row.hotelId !== actor.hotel_id)) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "形象不存在");
    }
    const flags = {
      has_idle: Boolean(row.idleAnimData),
      has_speaking: Boolean(row.speakingAnimData),
      idle_rev: row.idleAnimRev,
      speaking_rev: row.speakingAnimRev,
    };
    if (variant === "meta") {
      return {
        avatar_id: row.id,
        variant: "meta" as const,
        data_url: "",
        width: row.width,
        height: row.height,
        ...flags,
        anim_job: this.animJobs.get(row.id) ?? null,
      };
    }
    if (variant === "idle" || variant === "speaking") {
      const bytes = variant === "idle" ? row.idleAnimData : row.speakingAnimData;
      const mime = variant === "idle" ? row.idleAnimMime : row.speakingAnimMime;
      if (!bytes || !mime) {
        throw new PersistenceError(
          ErrorReasonCode.NOT_FOUND,
          variant === "idle" ? "还没有待机动画" : "还没有说话动画",
        );
      }
      const canvas = animCanvas(row.width, row.height);
      return {
        avatar_id: row.id,
        variant,
        data_url: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`,
        width: canvas.width,
        height: canvas.height,
        ...flags,
      };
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
      has_idle: Boolean(row.idleAnimData),
      has_speaking: Boolean(row.speakingAnimData),
      idle_rev: row.idleAnimRev,
      speaking_rev: row.speakingAnimRev,
    };
  }

  private parseAnimKind(raw: string | null | undefined): AnimKind {
    if (raw === "idle" || raw === "speaking") return raw;
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "动画类型只能是 idle 或 speaking");
  }

  private async loadManagedAvatar(actor: AuthPrincipal, avatarId: string) {
    this.assertCanManage(actor);
    const row = await this.prisma.aiAvatar.findUnique({ where: { id: avatarId } });
    if (!row || row.hotelId !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "形象不存在");
    }
    return row;
  }

  private animPayload(row: {
    id: string;
    idleAnimData: Uint8Array | null;
    idleAnimMime: string | null;
    speakingAnimData: Uint8Array | null;
    speakingAnimMime: string | null;
    width: number | null;
    height: number | null;
  }) {
    const canvas = animCanvas(row.width, row.height);
    return {
      avatar_id: row.id,
      has_idle: Boolean(row.idleAnimData),
      has_speaking: Boolean(row.speakingAnimData),
      idle_url:
        row.idleAnimData && row.idleAnimMime
          ? `data:${row.idleAnimMime};base64,${Buffer.from(row.idleAnimData).toString("base64")}`
          : null,
      speaking_url:
        row.speakingAnimData && row.speakingAnimMime
          ? `data:${row.speakingAnimMime};base64,${Buffer.from(row.speakingAnimData).toString("base64")}`
          : null,
      width: canvas.width,
      height: canvas.height,
    };
  }

  /**
   * 基于已有立绘生成一段循环动画。
   * 只改五官关键帧，首尾强制用原立绘，保证循环接得上。
   */
  async generateAnimation(actor: AuthPrincipal, avatarId: string, rawKind: string) {
    const kind = this.parseAnimKind(rawKind);
    let row = await this.loadManagedAvatar(actor, avatarId);
    if (!row.iconData) row = (await this.upgradeLegacy(row.id)) ?? row;
    if (this.inFlight.has(actor.account_id)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "上一张形象还在生成中，请稍等");
    }
    const { width: canvasW, height: canvasH } = await this.rules.buildPrompt("动画关键帧", "front");
    const canvas = animCanvas(row.width, row.height);
    const rest = await resizePortraitFrame(Buffer.from(row.data), canvas.width, canvas.height);
    const reference = await flattenOnWhite(Buffer.from(row.data));

    this.takeQuota(actor.account_id);
    this.inFlight.add(actor.account_id);
    const specs = kind === "idle" ? IDLE_KEYFRAMES : SPEAKING_KEYFRAMES;
    this.setAnimJob(row.id, {
      kind,
      status: "running",
      step: 0,
      total: specs.length,
      message:
        kind === "idle"
          ? "正在生成待机动画：准备关键帧"
          : "正在生成说话动画：准备关键帧",
      error: "",
    });
    try {
      const generated: Buffer[] = [];
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i]!;
        this.setAnimJob(row.id, {
          kind,
          status: "running",
          step: i + 1,
          total: specs.length,
          message:
            kind === "idle"
              ? `正在生成待机动画：第 ${i + 1}/${specs.length} 帧`
              : `正在生成说话动画：第 ${i + 1}/${specs.length} 帧`,
          error: "",
        });
        const bytes = await this.callImageModel(spec.prompt, canvasW, canvasH, reference);
        generated.push(await matteAnimFrame(bytes, canvas.width, canvas.height));
      }
      const first = generated[0];
      const second = generated[1];
      if (!first || !second) {
        throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "动画关键帧不足，请重试");
      }
      const timeline =
        kind === "idle" ? idleTimeline(rest, first, second) : speakingTimeline(rest, first, second);
      const webp = await encodeAnimWebp(timeline.frames, timeline.delays, canvas.width, canvas.height);
      const updated = await this.prisma.aiAvatar.update({
        where: { id: row.id },
        data:
          kind === "idle"
            ? {
                idleAnimData: new Uint8Array(webp),
                idleAnimMime: ANIM_MIME,
                idleAnimRev: { increment: 1 },
              }
            : {
                speakingAnimData: new Uint8Array(webp),
                speakingAnimMime: ANIM_MIME,
                speakingAnimRev: { increment: 1 },
              },
      });
      await this.audit.append({
        actor,
        action: AuditActions.SENSITIVE_ACCESS,
        targetType: "ai_avatar",
        targetId: row.id,
        afterSummary: { purpose: "ai.avatar.animation", kind, format: ANIM_MIME },
      });
      this.setAnimJob(row.id, {
        kind,
        status: "done",
        step: specs.length,
        total: specs.length,
        message: kind === "idle" ? "待机动画已生成" : "说话动画已生成",
        error: "",
      });
      return this.animPayload(updated);
    } catch (error) {
      const message =
        error instanceof PersistenceError
          ? error.message
          : "动画生成失败，请稍后重试";
      this.setAnimJob(row.id, {
        kind,
        status: "failed",
        step: 0,
        total: specs.length,
        message,
        error: message,
      });
      if (error instanceof PersistenceError) throw error;
      this.logger.warn(`avatar animation failed: ${error instanceof Error ? error.message : "unknown"}`);
      throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "动画生成失败，请稍后重试");
    } finally {
      this.inFlight.delete(actor.account_id);
    }
  }

  private setAnimJob(
    avatarId: string,
    job: {
      kind: AnimKind;
      status: "running" | "done" | "failed";
      step: number;
      total: number;
      message: string;
      error: string;
    },
  ) {
    this.animJobs.set(avatarId, job);
  }

  /** 删除一段或全部动画；立绘本身保留 */
  async clearAnimation(actor: AuthPrincipal, avatarId: string, rawKind?: string | null) {
    const row = await this.loadManagedAvatar(actor, avatarId);
    const kind = rawKind ? this.parseAnimKind(rawKind) : null;
    const updated = await this.prisma.aiAvatar.update({
      where: { id: row.id },
      data:
        kind === "idle"
          ? { idleAnimData: null, idleAnimMime: null, idleAnimRev: 0 }
          : kind === "speaking"
            ? { speakingAnimData: null, speakingAnimMime: null, speakingAnimRev: 0 }
            : {
                idleAnimData: null,
                idleAnimMime: null,
                speakingAnimData: null,
                speakingAnimMime: null,
                idleAnimRev: 0,
                speakingAnimRev: 0,
              },
    });
    return this.animPayload(updated);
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
      where: { id: avatarId, instances: { none: {} }, accounts: { none: {} } },
    });
  }

  /**
   * 批量取头像小图（聊天 / 通讯录列表用）。只返回本酒店的；取不到的 id 直接略过，前端回落到文字头像。
   * 旧版没有头像小图的形象会顺手升级。
   */
  async batchIcons(actor: AuthPrincipal, rawIds: string[]) {
    const ids = [...new Set((Array.isArray(rawIds) ? rawIds : []).filter((x) => typeof x === "string" && x))].slice(
      0,
      80,
    );
    if (ids.length === 0) return { items: [] as Array<{ avatar_id: string; data_url: string }> };
    const rows = await this.prisma.aiAvatar.findMany({
      where: { id: { in: ids }, ...(actor.hotel_id ? { hotelId: actor.hotel_id } : {}) },
    });
    const items: Array<{ avatar_id: string; data_url: string }> = [];
    for (const original of rows) {
      const row = original.iconData ? original : ((await this.upgradeLegacy(original.id)) ?? original);
      if (!row.iconData) continue;
      items.push({
        avatar_id: row.id,
        data_url: `data:image/png;base64,${Buffer.from(row.iconData as Uint8Array).toString("base64")}`,
      });
    }
    return { items };
  }

  private assertCanHaveOwnAvatar(actor: AuthPrincipal) {
    if (actor.role === AccountRole.AI) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "AI 账号的形象请在组织管理里生成");
    }
    if (!actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号不属于某家酒店，暂不支持设置头像");
    }
  }

  /** 我当前的头像（没有则 avatar_id 为 null） */
  async getMyAvatar(actor: AuthPrincipal) {
    const account = await this.prisma.account.findUnique({
      where: { id: actor.account_id },
      select: { avatarId: true },
    });
    if (!account?.avatarId) return { avatar_id: null as string | null, data_url: null as string | null };
    const icon = await this.batchIcons(actor, [account.avatarId]);
    const hit = icon.items[0];
    return { avatar_id: account.avatarId, data_url: hit?.data_url ?? null };
  }

  /** 真人账号上传自己的头像：裁成 256 方形 PNG，替换旧头像 */
  async uploadMyAvatar(actor: AuthPrincipal, dataUrl: string) {
    this.assertCanHaveOwnAvatar(actor);
    const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
    if (!match) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请选择 PNG / JPG / WebP 图片");
    }
    const source = Buffer.from((match[2] as string).replace(/\s+/g, ""), "base64");
    if (source.length === 0 || source.length > 1_500_000) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "图片太大了，请换一张小一点的（1.5MB 以内）");
    }
    let icon: Buffer;
    try {
      icon = await makeUploadedIcon(source);
    } catch {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "这张图片无法识别，请换一张");
    }
    const previous = await this.prisma.account.findUnique({
      where: { id: actor.account_id },
      select: { avatarId: true },
    });
    const row = await this.prisma.aiAvatar.create({
      data: {
        hotelId: actor.hotel_id as string,
        createdByAccountId: actor.account_id,
        mime: "image/png",
        data: new Uint8Array(icon),
        iconData: new Uint8Array(icon),
        width: 256,
        height: 256,
        description: "upload",
      },
    });
    await this.prisma.account.update({ where: { id: actor.account_id }, data: { avatarId: row.id } });
    await this.deleteIfUnused(previous?.avatarId);
    return { avatar_id: row.id, data_url: `data:image/png;base64,${icon.toString("base64")}` };
  }

  async clearMyAvatar(actor: AuthPrincipal) {
    this.assertCanHaveOwnAvatar(actor);
    const previous = await this.prisma.account.findUnique({
      where: { id: actor.account_id },
      select: { avatarId: true },
    });
    await this.prisma.account.update({ where: { id: actor.account_id }, data: { avatarId: null } });
    await this.deleteIfUnused(previous?.avatarId);
    return { avatar_id: null as string | null, data_url: null as string | null };
  }
}