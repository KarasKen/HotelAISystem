import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { AI_VOICE_CATALOG } from "./ai-voice-catalog.data";
import {
  AI_VOICE_BASELINE_LANGUAGE,
  AI_VOICE_PREVIEW_LANGUAGES,
  findPreviewLanguage,
} from "./ai-voice-previews";
import { VoiceService } from "./voice.service";
import { streamTtsHttp } from "./volcano-tts.client";

export type AiVoiceListItem = {
  id: string;
  label: string;
  scene: string;
  gender: string;
  lang: string;
};

export type AiVoicePreviewResult =
  | { ok: true; audio_base64: string; format: "mp3"; language: string }
  | { ok: false; removed: boolean; message: string };

/** 每个账号每分钟最多试听次数（每次都是真实合成，防刷） */
const PREVIEW_PER_MINUTE = 20;
/** 失效音色复检：先 1 分钟后跑一次，之后每 6 小时 */
const RECHECK_FIRST_DELAY_MS = 60_000;
const RECHECK_INTERVAL_MS = 6 * 60 * 60_000;

/**
 * 判断是不是「音色本身不可用」（而不是网络 / 限流 / Key 问题）。
 * 只有这类错误才会触发下线；其余视为暂时性故障，音色保持原状。
 */
export function isVoiceRejectedError(message: string): boolean {
  if (/returned no audio/i.test(message)) return true;
  if (/rate|limit|quota|concurren|too many/i.test(message)) return false;
  const upstreamClientError = /TTS HTTP failed \((400|404)\)|TTS error code 45\d{6}/.test(message);
  return (
    upstreamClientError &&
    /speaker|voice|resource id|not (exist|found|support|grant|authoriz)|invalid/i.test(message)
  );
}

/**
 * AI 音色目录（数据库为准，前端不再内置列表）：
 * - 启动时把种子目录同步进 ai_voices（新增的自动上线）
 * - 试听时顺带验证：音色失效 -> 自动下线
 * - 定时复检已下线音色：恢复可用 -> 自动上线
 */
@Injectable()
export class AiVoiceCatalogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiVoiceCatalogService.name);
  private firstTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly previewHits = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly voice: VoiceService,
  ) {}

  async onModuleInit() {
    try {
      await this.syncSeedCatalog();
    } catch (error) {
      this.logger.warn(`音色目录同步失败：${error instanceof Error ? error.message : String(error)}`);
    }
    this.firstTimer = setTimeout(() => {
      void this.recheckDisabled();
      this.timer = setInterval(() => void this.recheckDisabled(), RECHECK_INTERVAL_MS);
      this.timer.unref?.();
    }, RECHECK_FIRST_DELAY_MS);
    this.firstTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.firstTimer) clearTimeout(this.firstTimer);
    if (this.timer) clearInterval(this.timer);
  }

  /** 种子目录 -> 数据库。已存在的音色只更新展示信息，不动 status（避免把自动下线的又拉回来）。 */
  async syncSeedCatalog() {
    for (const [index, item] of AI_VOICE_CATALOG.entries()) {
      await this.prisma.aiVoice.upsert({
        where: { id: item.id },
        create: {
          id: item.id,
          label: item.label,
          scene: item.scene,
          gender: item.gender,
          lang: item.lang,
          sortOrder: index,
        },
        update: {
          label: item.label,
          scene: item.scene,
          gender: item.gender,
          lang: item.lang,
          sortOrder: index,
        },
      });
    }
    // 种子目录里已经删掉的音色：下线（不物理删除，已有 AI 还引用着）
    const seedIds = AI_VOICE_CATALOG.map((item) => item.id);
    await this.prisma.aiVoice.updateMany({
      where: { id: { notIn: seedIds }, status: "active" },
      data: { status: "disabled", disabledAt: new Date(), lastError: "已从音色目录移除" },
    });
  }

  /** 当前可选音色 + 试听语言。前端定时拉取即可热更新。 */
  async listActive(): Promise<{
    voices: AiVoiceListItem[];
    languages: Array<{ code: string; label: string }>;
    version: string;
  }> {
    const rows = await this.prisma.aiVoice.findMany({
      where: { status: "active" },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
    const latest = rows.reduce((max, row) => Math.max(max, row.updatedAt.getTime()), 0);
    return {
      voices: rows.map((row) => ({
        id: row.id,
        label: row.label,
        scene: row.scene,
        gender: row.gender,
        lang: row.lang,
      })),
      languages: AI_VOICE_PREVIEW_LANGUAGES.map((item) => ({ code: item.code, label: item.label })),
      version: `${rows.length}-${latest}`,
    };
  }

  /** 保存 AI 配置时校验：音色必须在当前可选目录里（保持原值不变的老数据不拦）。 */
  async assertSelectable(speaker: string | null, current?: string | null) {
    if (!speaker || speaker === current) return;
    const row = await this.prisma.aiVoice.findUnique({ where: { id: speaker } });
    if (!row || row.status !== "active") {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        "所选音色当前不可用，请在音色列表中重新选择",
      );
    }
  }

  private checkPreviewRate(accountId: string) {
    const now = Date.now();
    const hits = (this.previewHits.get(accountId) ?? []).filter((t) => now - t < 60_000);
    if (hits.length >= PREVIEW_PER_MINUTE) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "试听太频繁，请稍后再试");
    }
    hits.push(now);
    this.previewHits.set(accountId, hits);
  }

  private async synthesize(
    apiKey: string,
    voiceId: string,
    text: string,
    locale?: string,
  ): Promise<string> {
    const chunks: Buffer[] = [];
    await streamTtsHttp({
      apiKey,
      text,
      speaker: voiceId,
      locale,
      onChunk: (chunk) => {
        if (chunk.audioBase64) chunks.push(Buffer.from(chunk.audioBase64, "base64"));
      },
    });
    const merged = Buffer.concat(chunks);
    if (!merged.length) throw new Error("TTS HTTP returned no audio");
    return merged.toString("base64");
  }

  /**
   * 合成；若是「音色被拒」则间隔重试（上游偶发返回空音频，实测会有），连续 3 次都被拒才算确认失效。
   * 返回 audio 或 null（确认失效）；暂时性故障直接抛出。
   */
  private async synthesizeConfirmed(
    apiKey: string,
    voiceId: string,
    text: string,
    locale?: string,
  ): Promise<string | null> {
    const attempts = 3;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await this.synthesize(apiKey, voiceId, text, locale);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!isVoiceRejectedError(message)) throw error;
        if (attempt < attempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        }
      }
    }
    return null;
  }

  private async markOk(voiceId: string) {
    await this.prisma.aiVoice.update({
      where: { id: voiceId },
      data: { lastCheckedAt: new Date(), lastOkAt: new Date(), lastError: null },
    });
  }

  private async disable(voiceId: string, reason: string) {
    this.logger.warn(`音色 ${voiceId} 验证失败，已自动下线：${reason}`);
    await this.prisma.aiVoice.update({
      where: { id: voiceId },
      data: {
        status: "disabled",
        disabledAt: new Date(),
        lastCheckedAt: new Date(),
        lastError: reason.slice(0, 200),
      },
    });
  }

  /**
   * 试听 = 验证：用示范句合成，成功即证明该音色可用；
   * 被上游确认拒绝（且中文基线句也不行）则自动下线。
   * 某个外语合成失败但中文正常 → 只提示该语言暂不支持，不下线音色。
   */
  async preview(
    accountId: string,
    voiceId: string,
    languageCode?: string,
  ): Promise<AiVoicePreviewResult> {
    const language = findPreviewLanguage(languageCode);
    if (!language) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "不支持的试听语言");
    }
    const voice = await this.prisma.aiVoice.findUnique({ where: { id: voiceId } });
    if (!voice || voice.status !== "active") {
      return { ok: false, removed: true, message: "该音色已下线，列表已更新" };
    }
    this.checkPreviewRate(accountId);
    const { apiKey } = await this.voice.requireSpeechKey();

    try {
      const audio = await this.synthesizeConfirmed(apiKey, voiceId, language.text, language.code);
      if (audio) {
        await this.markOk(voiceId);
        return { ok: true, audio_base64: audio, format: "mp3", language: language.code };
      }

      // 该语言被拒：用中文基线句判断是「音色失效」还是「只是不支持这门语言」
      if (language.code !== AI_VOICE_BASELINE_LANGUAGE) {
        const baseline = findPreviewLanguage(AI_VOICE_BASELINE_LANGUAGE)!;
        const baselineAudio = await this.synthesizeConfirmed(
          apiKey,
          voiceId,
          baseline.text,
          baseline.code,
        );
        if (baselineAudio) {
          await this.markOk(voiceId);
          return {
            ok: false,
            removed: false,
            message: `${language.label}试听暂时不可用，请重试或换一种语言（该音色本身正常）`,
          };
        }
      }

      await this.disable(voiceId, "合成被上游拒绝（音色未开通或已下架）");
      return { ok: false, removed: true, message: "该音色当前账号不可用，已自动从列表移除" };
    } catch (error) {
      // 网络 / 限流 / Key 等暂时性问题：不动音色状态
      this.logger.warn(
        `音色试听暂时失败 ${voiceId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { ok: false, removed: false, message: "试听暂时失败，请稍后重试" };
    }
  }

  /** 定时复检已下线音色：恢复可用的自动重新上线。 */
  async recheckDisabled() {
    try {
      const rows = await this.prisma.aiVoice.findMany({
        where: { status: "disabled" },
        take: 100,
      });
      if (!rows.length) return;
      const { apiKey } = await this.voice.requireSpeechKey();
      const seedIds = new Set(AI_VOICE_CATALOG.map((item) => item.id));
      for (const row of rows) {
        if (!seedIds.has(row.id)) continue;
        try {
          const audio = await this.synthesizeConfirmed(apiKey, row.id, "好");
          if (audio) {
            await this.prisma.aiVoice.update({
              where: { id: row.id },
              data: {
                status: "active",
                disabledAt: null,
                lastError: null,
                lastCheckedAt: new Date(),
                lastOkAt: new Date(),
              },
            });
            this.logger.log(`音色 ${row.id} 已恢复可用，自动重新上线`);
          } else {
            await this.prisma.aiVoice.update({
              where: { id: row.id },
              data: { lastCheckedAt: new Date() },
            });
          }
        } catch {
          /* 暂时性故障：保持下线，下个周期再试 */
        }
      }
    } catch (error) {
      this.logger.warn(`音色复检跳过：${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
