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

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_RETRIES = 2;

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private provider: LlmProvider = new MockLlmProvider();

  setProvider(provider: LlmProvider) {
    this.provider = provider;
  }

  getProviderName() {
    return this.provider.name;
  }

  /**
   * Run intent completion with timeout + limited retries.
   * Never writes tasks — only returns schema-validated intent.
   */
  async completeIntent(messages: LlmChatMessage[], timeoutMs = DEFAULT_TIMEOUT_MS) {
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        const raw = await this.withTimeout(
          this.provider.completeIntent({ messages, timeoutMs }),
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
          `llm attempt=${attempt} provider=${this.provider.name} err=${error instanceof Error ? error.message : "unknown"}`,
        );
      }
    }
    throw new PersistenceError(
      ErrorReasonCode.DEPENDENCY_UNAVAILABLE,
      "LLM temporarily unavailable",
      {
        recoverable: true,
        provider: this.provider.name,
        detail: lastError instanceof Error ? lastError.message : "unknown",
      },
    );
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
