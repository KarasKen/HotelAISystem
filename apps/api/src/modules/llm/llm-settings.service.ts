import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { decryptSecret, encryptSecret, maskSecret } from "./secret-box";
import { MockLlmProvider } from "./mock.provider";
import { OpenAiCompatProvider } from "./openai-compat.provider";
import type { LlmProvider } from "./llm.types";

export const LLM_PROVIDERS = ["mock", "volcano", "deepseek"] as const;
export type LlmProviderId = (typeof LLM_PROVIDERS)[number];

const DEFAULTS: Record<
  LlmProviderId,
  { displayName: string; baseUrl: string; model: string }
> = {
  mock: { displayName: "本地 Mock", baseUrl: "local://mock", model: "mock" },
  volcano: {
    displayName: "火山方舟 / 豆包",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "",
  },
  deepseek: {
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
  },
};

@Injectable()
export class LlmSettingsService implements OnModuleInit {
  private readonly logger = new Logger(LlmSettingsService.name);
  private cache: { at: number; provider: LlmProvider; name: string } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    try {
      await this.ensureSeedRows();
      await this.refreshActiveProvider();
    } catch (error) {
      this.logger.warn(
        `LLM settings init deferred (DB unavailable?): ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  private assertSystemAdmin(actor: AuthPrincipal) {
    if (
      actor.role !== AccountRole.SYSTEM_ADMIN &&
      actor.role !== AccountRole.OPS_ADMIN
    ) {
      throw new PersistenceError(
        ErrorReasonCode.FORBIDDEN,
        "Only system/ops admin can manage LLM providers",
      );
    }
  }

  async ensureSeedRows() {
    for (const provider of LLM_PROVIDERS) {
      const def = DEFAULTS[provider];
      await this.prisma.llmProviderSetting.upsert({
        where: { provider },
        create: {
          provider,
          displayName: def.displayName,
          baseUrl: def.baseUrl,
          model: def.model,
          enabled: provider === "mock",
          isDefault: provider === "mock",
          extra: { compat: provider === "mock" ? "local" : "openai" },
        },
        update: {},
      });
    }
  }

  async list(actor: AuthPrincipal) {
    this.assertSystemAdmin(actor);
    await this.ensureSeedRows();
    const rows = await this.prisma.llmProviderSetting.findMany({
      orderBy: { provider: "asc" },
    });
    return rows.map((r) => this.serialize(r));
  }

  async upsert(
    actor: AuthPrincipal,
    provider: string,
    input: {
      display_name?: string;
      base_url?: string;
      model?: string;
      api_key?: string;
      enabled?: boolean;
      make_default?: boolean;
      extra?: Record<string, unknown>;
    },
  ) {
    this.assertSystemAdmin(actor);
    if (!LLM_PROVIDERS.includes(provider as LlmProviderId)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "Unknown LLM provider");
    }
    await this.ensureSeedRows();

    const existing = await this.prisma.llmProviderSetting.findUnique({
      where: { provider },
    });
    if (!existing) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Provider row missing");
    }

    const data: {
      displayName?: string;
      baseUrl?: string;
      model?: string;
      enabled?: boolean;
      isDefault?: boolean;
      apiKeyCiphertext?: string | null;
      apiKeyLast4?: string | null;
      extra?: object;
      updatedByAccountId: string;
    } = {
      updatedByAccountId: actor.account_id,
    };

    if (input.display_name !== undefined) data.displayName = input.display_name;
    if (input.base_url !== undefined) data.baseUrl = input.base_url.replace(/\/$/, "");
    if (input.model !== undefined) data.model = input.model;
    if (input.enabled !== undefined) data.enabled = input.enabled;
    if (input.extra !== undefined) data.extra = input.extra;

    if (input.api_key !== undefined) {
      const key = input.api_key.trim();
      if (key === "") {
        data.apiKeyCiphertext = null;
        data.apiKeyLast4 = null;
      } else {
        data.apiKeyCiphertext = encryptSecret(key);
        data.apiKeyLast4 = key.slice(-4);
      }
    }

    if (input.make_default) {
      data.isDefault = true;
      data.enabled = true;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.make_default) {
        await tx.llmProviderSetting.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.llmProviderSetting.update({
        where: { provider },
        data,
      });
    });

    await this.audit.append({
      actor,
      action: AuditActions.SENSITIVE_ACCESS,
      targetType: "llm_provider_setting",
      targetId: updated.id,
      afterSummary: {
        purpose: "llm.provider.upsert",
        provider,
        enabled: updated.enabled,
        is_default: updated.isDefault,
        key_updated: input.api_key !== undefined,
        // never log key values
      },
    });

    this.cache = null;
    await this.refreshActiveProvider();
    return this.serialize(updated);
  }

  async setDefault(actor: AuthPrincipal, provider: string) {
    return this.upsert(actor, provider, { make_default: true, enabled: true });
  }

  /** Build runtime provider from DB (+ env bootstrap fallback). */
  async resolveRuntimeProvider(): Promise<LlmProvider> {
    if (this.cache && Date.now() - this.cache.at < 5_000) {
      return this.cache.provider;
    }
    return this.refreshActiveProvider();
  }

  async refreshActiveProvider(): Promise<LlmProvider> {
    try {
      await this.ensureSeedRows();
      const row =
        (await this.prisma.llmProviderSetting.findFirst({
          where: { isDefault: true, enabled: true },
        })) ??
        (await this.prisma.llmProviderSetting.findFirst({
          where: { enabled: true },
          orderBy: { updatedAt: "desc" },
        }));

      const provider = this.buildProvider(row);
      this.cache = { at: Date.now(), provider, name: provider.name };
      return provider;
    } catch (error) {
      this.logger.warn(
        `LLM settings load failed, using mock: ${error instanceof Error ? error.message : "unknown"}`,
      );
      const mock = new MockLlmProvider();
      this.cache = { at: Date.now(), provider: mock, name: mock.name };
      return mock;
    }
  }

  private buildProvider(
    row: {
      provider: string;
      baseUrl: string;
      model: string;
      apiKeyCiphertext: string | null;
      enabled: boolean;
    } | null,
  ): LlmProvider {
    if (!row || row.provider === "mock" || !row.enabled) {
      return new MockLlmProvider();
    }

    // Env bootstrap if DB key empty (admin can overwrite later)
    const envKey =
      row.provider === "volcano"
        ? process.env.VOLCANO_API_KEY
        : row.provider === "deepseek"
          ? process.env.DEEPSEEK_API_KEY
          : undefined;
    const envModel =
      row.provider === "volcano"
        ? process.env.VOLCANO_MODEL
        : row.provider === "deepseek"
          ? process.env.DEEPSEEK_MODEL
          : undefined;
    const envBase =
      row.provider === "volcano"
        ? process.env.VOLCANO_BASE_URL
        : row.provider === "deepseek"
          ? process.env.DEEPSEEK_BASE_URL
          : undefined;

    let apiKey = "";
    if (row.apiKeyCiphertext) {
      try {
        apiKey = decryptSecret(row.apiKeyCiphertext);
      } catch {
        this.logger.warn(`failed to decrypt ${row.provider} api key`);
      }
    }
    if (!apiKey && envKey) apiKey = envKey;

    const model = row.model || envModel || "";
    const baseUrl = envBase || row.baseUrl;

    if (!apiKey || !model) {
      this.logger.warn(
        `${row.provider} selected but key/model missing — falling back to mock`,
      );
      return new MockLlmProvider();
    }

    return new OpenAiCompatProvider(row.provider, {
      baseUrl,
      apiKey,
      model,
    });
  }

  private serialize(row: {
    id: string;
    provider: string;
    displayName: string;
    baseUrl: string;
    model: string;
    apiKeyCiphertext: string | null;
    apiKeyLast4: string | null;
    enabled: boolean;
    isDefault: boolean;
    extra: unknown;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      provider: row.provider,
      display_name: row.displayName,
      base_url: row.baseUrl,
      model: row.model,
      api_key_configured: Boolean(row.apiKeyCiphertext) || this.envKeyPresent(row.provider),
      api_key_masked: maskSecret(row.apiKeyLast4) ?? (this.envKeyPresent(row.provider) ? "****env" : null),
      enabled: row.enabled,
      is_default: row.isDefault,
      extra: row.extra ?? {},
      updated_at: row.updatedAt.toISOString(),
    };
  }

  private envKeyPresent(provider: string) {
    if (provider === "volcano") return Boolean(process.env.VOLCANO_API_KEY);
    if (provider === "deepseek") return Boolean(process.env.DEEPSEEK_API_KEY);
    return false;
  }
}
