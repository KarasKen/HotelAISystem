import { Injectable, Logger } from "@nestjs/common";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { MockLlmProvider } from "./mock.provider";
import {
  type LlmChatMessage,
  type LlmIntentResult,
  type LlmProvider,
  LlmRecoverableError,
  llmIntentResultSchema,
} from "./llm.types";
import { LlmSettingsService } from "./llm-settings.service";

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RETRIES = 2;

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
   * Run intent completion with timeout + limited retries.
   * Never writes tasks — only returns schema-validated intent.
   */
  async completeIntent(messages: LlmChatMessage[], timeoutMs = DEFAULT_TIMEOUT_MS) {
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const provider = await this.resolveProvider();
      try {
        const raw = await this.withTimeout(
          provider.completeIntent({ messages, timeoutMs }),
          timeoutMs,
        );
        const parsed = llmIntentResultSchema.safeParse(raw);
        if (!parsed.success) {
          throw new LlmRecoverableError("LLM output failed schema validation");
        }
        return parsed.data;
      } catch (error) {
        lastError = error;
        this.logger.warn(
          `llm attempt=${attempt} provider=${provider.name} err=${error instanceof Error ? error.message : "unknown"}`,
        );
      }
    }
    throw new PersistenceError(
      ErrorReasonCode.DEPENDENCY_UNAVAILABLE,
      "LLM temporarily unavailable",
      {
        recoverable: true,
        detail: lastError instanceof Error ? lastError.message : "unknown",
      },
    );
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
