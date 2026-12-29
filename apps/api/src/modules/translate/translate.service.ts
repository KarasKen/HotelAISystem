import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { AuthPrincipal } from "@hotel/contracts";
import { PrismaService } from "../../prisma/prisma.service";
import { LlmService } from "../llm/llm.service";
import type { LlmUsageContext } from "../llm/llm-usage";
import { currentUiLocale, type UiLocale } from "./locale";

const LOCALE_NAME: Record<UiLocale, string> = {
  en: "English",
  "zh-CN": "Simplified Chinese",
  "zh-TW": "Traditional Chinese (Taiwan)",
  ja: "Japanese",
  ko: "Korean",
  th: "Thai",
  vi: "Vietnamese",
  id: "Indonesian",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese (Brazil)",
  ru: "Russian",
};

const SYSTEM = `You translate messages inside a hotel service system: guest requests, task summaries, staff replies and chat messages.
Translate each item into the target language. Rules:
- Keep the meaning exactly. Do not answer, explain, add or remove information.
- If an item is already in the target language, return it unchanged.
- Keep room numbers, names, dates, amounts, IDs, line breaks and list structure.
- Items may be in any language; detect it yourself.
- Reply with one JSON object only: {"items": ["...", "..."]} with the same number of items in the same order.`;

/** 单次调用最多带多少条 / 多少字，避免超出输出长度 */
const BATCH_ITEMS = 20;
const BATCH_CHARS = 3000;
const MAX_ITEM_CHARS = 4000;

const HAN = /\p{Script=Han}/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;
const THAI = /\p{Script=Thai}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const LETTER = /\p{L}/u;

/**
 * 文字系统已经对得上时不翻：中文界面看中文、日文界面看带假名的日文等。
 * 拉丁字母语言之间（英/西/法…）无法只靠文字系统区分，一律交给模型判断。
 */
function alreadyInLocale(text: string, locale: UiLocale): boolean {
  switch (locale) {
    case "zh-CN":
      return HAN.test(text) && !KANA.test(text) && !HANGUL.test(text);
    case "ja":
      return KANA.test(text);
    case "ko":
      return HANGUL.test(text);
    case "th":
      return THAI.test(text);
    case "ru":
      return CYRILLIC.test(text);
    default:
      return false;
  }
}

function needsTranslation(text: string, locale: UiLocale): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_ITEM_CHARS) return false;
  // 纯数字、房号、时间等没有可翻的文字
  if (!LETTER.test(trimmed)) return false;
  // 服务端固定系统文案由前端字典翻译
  if (/^语音 \d+″$/.test(trimmed)) return false;
  return !alreadyInLocale(trimmed, locale);
}

function hashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function parseItems(raw: string, expected: number): string[] | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as { items?: unknown };
    if (!Array.isArray(parsed.items) || parsed.items.length !== expected) return null;
    const items = parsed.items.map((item) => (typeof item === "string" ? item.trim() : ""));
    return items.every(Boolean) ? items : null;
  } catch {
    return null;
  }
}

/**
 * 业务内容按「看的人」的界面语言翻译。原文不动，译文进缓存表。
 * 模型不可用或失败时原样返回，页面照常显示。
 */
@Injectable()
export class TranslateService {
  private readonly logger = new Logger(TranslateService.name);
  /** 同一句正在翻译时，后来的请求等同一个结果，不重复调用模型 */
  private readonly inflight = new Map<string, Promise<string>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  usageFor(actor: AuthPrincipal): LlmUsageContext {
    return {
      hotelOwnerId: actor.hotel_owner_id ?? null,
      hotelId: actor.hotel_id ?? null,
      branchId: actor.branch_id ?? null,
      vpAccountId: actor.role === "hotel_vp" ? actor.account_id : null,
      purpose: "translate",
    };
  }

  async one(
    text: string | null | undefined,
    usage: LlmUsageContext,
    locale?: UiLocale | null,
  ): Promise<string> {
    if (!text) return text ?? "";
    const [out] = await this.many([text], usage, locale);
    return out ?? text;
  }

  /** 按输入顺序返回译文；不需要翻或翻失败的位置保留原文。locale 缺省时用当前界面语言。 */
  async many(texts: string[], usage: LlmUsageContext, localeOverride?: UiLocale | null): Promise<string[]> {
    const locale = localeOverride ?? currentUiLocale();
    const out = [...texts];
    if (!locale) return out;
    const todo = [...new Set(texts.filter((text) => needsTranslation(text, locale)))];
    if (!todo.length) return out;

    const resolved = new Map<string, string>();
    const waiting: Array<Promise<void>> = [];
    const missing: string[] = [];
    for (const text of todo) {
      const pending = this.inflight.get(`${locale}:${hashOf(text)}`);
      if (pending) {
        waiting.push(pending.then((value) => void resolved.set(text, value)));
      } else {
        missing.push(text);
      }
    }

    if (missing.length) {
      const hashes = missing.map(hashOf);
      const cached = await this.prisma.contentTranslation.findMany({
        where: { targetLocale: locale, sourceHash: { in: hashes } },
        select: { sourceHash: true, translatedText: true },
      });
      const byHash = new Map(cached.map((row) => [row.sourceHash, row.translatedText]));
      const uncached: string[] = [];
      missing.forEach((text, i) => {
        const hit = byHash.get(hashes[i]!);
        if (hit) resolved.set(text, hit);
        else uncached.push(text);
      });
      if (uncached.length && (await this.llm.getProviderName()) !== "mock") {
        for (const batch of this.batches(uncached)) {
          const job = this.translateBatch(batch, locale, usage);
          batch.forEach((text, i) => {
            const key = `${locale}:${hashOf(text)}`;
            const single = job.then((values) => values[i] ?? text);
            this.inflight.set(key, single);
            void single.finally(() => this.inflight.delete(key));
            waiting.push(single.then((value) => void resolved.set(text, value)));
          });
        }
      }
    }

    await Promise.all(waiting);
    return out.map((text) => resolved.get(text) ?? text);
  }

  private batches(texts: string[]): string[][] {
    const result: string[][] = [];
    let current: string[] = [];
    let chars = 0;
    for (const text of texts) {
      if (current.length && (current.length >= BATCH_ITEMS || chars + text.length > BATCH_CHARS)) {
        result.push(current);
        current = [];
        chars = 0;
      }
      current.push(text);
      chars += text.length;
    }
    if (current.length) result.push(current);
    return result;
  }

  /** 返回与 batch 等长的结果；失败的位置是原文 */
  private async translateBatch(batch: string[], locale: UiLocale, usage: LlmUsageContext): Promise<string[]> {
    try {
      const raw = await this.llm.completeJson({
        system: SYSTEM,
        user: JSON.stringify({ target_language: LOCALE_NAME[locale], items: batch }),
        timeoutMs: 30_000,
        maxTokens: 4000,
        usage,
      });
      const items = parseItems(raw, batch.length);
      if (!items) {
        this.logger.warn(`translate ${locale}: 模型输出条数不符，保留原文`);
        return batch;
      }
      await this.prisma.contentTranslation.createMany({
        data: batch.map((text, i) => ({
          sourceHash: hashOf(text),
          targetLocale: locale,
          translatedText: items[i]!,
        })),
        skipDuplicates: true,
      });
      return items;
    } catch (error) {
      this.logger.warn(`translate ${locale} failed: ${error instanceof Error ? error.message : "unknown"}`);
      return batch;
    }
  }
}
