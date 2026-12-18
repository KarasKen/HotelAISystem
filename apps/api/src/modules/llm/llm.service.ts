import { Injectable, Logger } from "@nestjs/common";
import { MockLlmProvider } from "./mock.provider";
import {
  type LlmChatMessage,
  type LlmIntentResult,
  type LlmProvider,
  LlmRecoverableError,
  llmIntentResultSchema,
} from "./llm.types";
import { normalizeIntentPayload } from "./intent-normalize";
import { softLocalClarify } from "./local-intent-fastpath";
import { LlmSettingsService } from "./llm-settings.service";

/** 关思考后通常数秒内返回；仅整轮失败才本地兜底 */
const DEFAULT_TIMEOUT_MS = 12_000;

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private overrideProvider: LlmProvider | null = null;

  constructor(private readonly settings: LlmSettingsService) {}

  /** Test/harness override — production uses DB/env via LlmSettingsService. */
  setProvider(provider: LlmProvider) {
    this.overrideProvider = provider;
  }

  async getProviderName() {
    const p = await this.resolveProvider();
    return p.name;
  }

  /**
   * 意图识别：主路走远端流式；超时/失败才 softLocalClarify，不重试连环。
   */
  async completeIntent(
    messages: LlmChatMessage[],
    opts?: { timeoutMs?: number; onReplyDelta?: (text: string) => void },
  ) {
    const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const provider = await this.resolveProvider();
    const started = Date.now();
    try {
      const raw = await this.withTimeout(
        provider.completeIntent({
          messages,
          timeoutMs,
          onReplyDelta: opts?.onReplyDelta,
        }),
        timeoutMs,
      );
      const parsed =
        normalizeIntentPayload(raw) ??
        (() => {
          const direct = llmIntentResultSchema.safeParse(raw);
          return direct.success ? direct.data : null;
        })();
      if (!parsed) {
        throw new LlmRecoverableError("LLM output failed schema validation");
      }
      this.logger.log(`llm ok provider=${provider.name} ms=${Date.now() - started}`);
      return parsed;
    } catch (error) {
      this.logger.warn(
        `llm fallback provider=${provider.name} ms=${Date.now() - started} err=${error instanceof Error ? error.message : "unknown"}`,
      );
      return softLocalClarify(lastUser);
    }
  }

  /**
   * 回复落成之后的小判断。走当前对话接入点，不另开 endpoint。
   * 失败向上抛，由调用方决定不下任务。
   */
  async replyNeedsStaffTask(input: { guestText: string; reply: string; timeoutMs?: number }) {
    const timeoutMs = input.timeoutMs ?? 4_000;
    const provider = await this.resolveProvider();
    return this.withTimeout(
      provider.replyNeedsStaffTask({
        guestText: input.guestText,
        reply: input.reply,
        timeoutMs,
      }),
      timeoutMs,
    );
  }

  async completeJson(input: {
    system: string;
    user: string;
    images?: string[];
    timeoutMs?: number;
    maxTokens?: number;
  }) {
    const provider = await this.resolveProvider();
    return this.withTimeout(provider.completeJson(input), input.timeoutMs ?? 40_000);
  }

  private async resolveProvider(): Promise<LlmProvider> {
    if (this.overrideProvider) return this.overrideProvider;
    try {
      return await this.settings.resolveRuntimeProvider();
    } catch {
      return new MockLlmProvider();
    }
  }

  private withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new LlmRecoverableError("LLM timeout")), ms);
      promise
        .then((value) => {
          clearTimeout(timer);
          resolve(value);
        })
        .catch((error: unknown) => {
          clearTimeout(timer);
          reject(error);
        });
    });
  }
}
