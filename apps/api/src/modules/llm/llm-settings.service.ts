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
import { queryVolcengineBalance } from "./volcengine-billing";

export const LLM_PROVIDERS = ["mock", "volcano", "deepseek"] as const;
export type LlmProviderId = (typeof LLM_PROVIDERS)[number];

/** Volcano Ark endpoint roles used by the hotel platform. */
export const VOLCANO_ENDPOINT_ROLES = [
  "user",
  "system_image",
  "system_video",
] as const;
export type VolcanoEndpointRole = (typeof VOLCANO_ENDPOINT_ROLES)[number];

const VOLCANO_ENDPOINT_EXTRA_KEYS: Record<VolcanoEndpointRole, string> = {
  user: "endpoint_user",
  system_image: "endpoint_system_image",
  system_video: "endpoint_system_video",
};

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
      /** 用户端对话接入点（与 model 同步，客人/AI 账户对话用） */
      endpoint_user?: string;
      /** 系统端：经理建 AI 账号时生成数字人形象等图片素材 */
      endpoint_system_image?: string;
      /** 系统端：经理建 AI 账号时生成视频相关素材 */
      endpoint_system_video?: string;
      api_key?: string;
      /** Agent Plan 语音专属 Key（ASR/TTS）；音色在 AI 账号上配置，不在系统级 */
      speech_api_key?: string;
      enabled?: boolean;
      make_default?: boolean;
      extra?: Record<string, unknown>;
      billing_access_key_id?: string;
      billing_secret_access_key?: string;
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

    const prevExtra = asRecord(existing.extra);
    let nextExtra: Record<string, unknown> | undefined;
    if (input.extra !== undefined) {
      nextExtra = { ...prevExtra, ...input.extra };
    }
    if (provider === "volcano") {
      const roleUpdates: Array<[VolcanoEndpointRole, string | undefined]> = [
        ["user", input.endpoint_user],
        ["system_image", input.endpoint_system_image],
        ["system_video", input.endpoint_system_video],
      ];
      for (const [role, value] of roleUpdates) {
        if (value === undefined) continue;
        nextExtra = { ...(nextExtra ?? prevExtra) };
        nextExtra[VOLCANO_ENDPOINT_EXTRA_KEYS[role]] = value.trim();
      }
      // 用户端对话接入点与 model 字段保持一致（运行时客人对话读 model）
      const userEp =
        input.endpoint_user !== undefined
          ? input.endpoint_user.trim()
          : input.model !== undefined
            ? input.model.trim()
            : undefined;
      if (userEp !== undefined) {
        nextExtra = { ...(nextExtra ?? prevExtra) };
        nextExtra[VOLCANO_ENDPOINT_EXTRA_KEYS.user] = userEp;
        data.model = userEp;
      }
    }
    if (
      input.billing_access_key_id !== undefined ||
      input.billing_secret_access_key !== undefined
    ) {
      nextExtra = { ...(nextExtra ?? prevExtra) };
      if (input.billing_access_key_id !== undefined) {
        const ak = input.billing_access_key_id.trim();
        nextExtra.billing_access_key_id = ak || null;
        if (!ak) {
          nextExtra.billing_secret_access_key_ciphertext = null;
          nextExtra.billing_secret_access_key_last4 = null;
        }
      }
      if (input.billing_secret_access_key !== undefined) {
        const sk = input.billing_secret_access_key.trim();
        if (sk === "") {
          nextExtra.billing_secret_access_key_ciphertext = null;
          nextExtra.billing_secret_access_key_last4 = null;
        } else {
          nextExtra.billing_secret_access_key_ciphertext = encryptSecret(sk);
          nextExtra.billing_secret_access_key_last4 = sk.slice(-4);
        }
      }
    }
    if (provider === "volcano") {
      if (input.speech_api_key !== undefined) {
        nextExtra = { ...(nextExtra ?? prevExtra) };
        const speechKey = input.speech_api_key.trim();
        if (speechKey === "") {
          nextExtra.speech_api_key_ciphertext = null;
          nextExtra.speech_api_key_last4 = null;
        } else {
          nextExtra.speech_api_key_ciphertext = encryptSecret(speechKey);
          nextExtra.speech_api_key_last4 = speechKey.slice(-4);
        }
      }
    }
    if (nextExtra !== undefined) data.extra = nextExtra;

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
        billing_key_updated:
          input.billing_access_key_id !== undefined ||
          input.billing_secret_access_key !== undefined,
        speech_key_updated: input.speech_api_key !== undefined,
        // never log key values
      },
    });

    this.cache = null;
    await this.refreshActiveProvider();
    return this.serialize(updated);
  }

  async usage(actor: AuthPrincipal, provider: string) {
    this.assertSystemAdmin(actor);
    if (!LLM_PROVIDERS.includes(provider as LlmProviderId)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "Unknown LLM provider");
    }
    await this.ensureSeedRows();
    const row = await this.prisma.llmProviderSetting.findUnique({ where: { provider } });
    if (!row) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Provider row missing");
    }

    if (provider === "mock") {
      return {
        provider,
        queryable: false,
        currency: null,
        remaining: null,
        spent: null,
        details: {},
        message: "本地 Mock 不产生费用",
      };
    }

    if (provider === "deepseek") {
      return this.usageDeepseek(row);
    }
    if (provider === "volcano") {
      return this.usageVolcano(row);
    }
    return {
      provider,
      queryable: false,
      currency: null,
      remaining: null,
      spent: null,
      details: {},
      message: "该提供商暂不支持费用查询",
    };
  }

  private async usageDeepseek(row: {
    apiKeyCiphertext: string | null;
    baseUrl: string;
  }) {
    let apiKey = "";
    if (row.apiKeyCiphertext) {
      try {
        apiKey = decryptSecret(row.apiKeyCiphertext);
      } catch {
        /* ignore */
      }
    }
    if (!apiKey) apiKey = process.env.DEEPSEEK_API_KEY ?? "";
    if (!apiKey) {
      return {
        provider: "deepseek",
        queryable: false,
        currency: null,
        remaining: null,
        spent: null,
        details: {},
        message: "尚未配置 DeepSeek API Key，无法查询余额",
      };
    }

    const base = (process.env.DEEPSEEK_BASE_URL || row.baseUrl || "https://api.deepseek.com").replace(
      /\/$/,
      "",
    );
    const res = await fetch(`${base}/user/balance`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });
    const text = await res.text();
    let json: {
      is_available?: boolean;
      balance_infos?: Array<{
        currency?: string;
        total_balance?: string;
        granted_balance?: string;
        topped_up_balance?: string;
      }>;
    };
    try {
      json = JSON.parse(text) as typeof json;
    } catch {
      return {
        provider: "deepseek",
        queryable: false,
        currency: null,
        remaining: null,
        spent: null,
        details: {},
        message: `DeepSeek 余额接口返回无法解析（HTTP ${res.status}）`,
      };
    }
    if (!res.ok) {
      return {
        provider: "deepseek",
        queryable: false,
        currency: null,
        remaining: null,
        spent: null,
        details: { http_status: res.status },
        message: `DeepSeek 余额查询失败（HTTP ${res.status}）`,
      };
    }
    const info = json.balance_infos?.[0];
    return {
      provider: "deepseek",
      queryable: true,
      currency: info?.currency ?? "CNY",
      remaining: info?.total_balance ?? null,
      spent: null,
      details: {
        is_available: json.is_available ?? null,
        granted_balance: info?.granted_balance ?? null,
        topped_up_balance: info?.topped_up_balance ?? null,
      },
      message:
        "DeepSeek 可用 Key 查询剩余余额；累计花费请到 DeepSeek 控制台账单查看（本接口不返回花费）。",
    };
  }

  private async usageVolcano(row: { extra: unknown }) {
    const extra = asRecord(row.extra);
    let accessKeyId =
      typeof extra.billing_access_key_id === "string" ? extra.billing_access_key_id : "";
    let secretAccessKey = "";
    const cipher =
      typeof extra.billing_secret_access_key_ciphertext === "string"
        ? extra.billing_secret_access_key_ciphertext
        : "";
    if (cipher) {
      try {
        secretAccessKey = decryptSecret(cipher);
      } catch {
        /* ignore */
      }
    }
    if (!accessKeyId) accessKeyId = process.env.VOLCANO_ACCESS_KEY_ID ?? "";
    if (!secretAccessKey) {
      secretAccessKey =
        process.env.VOLCANO_SECRET_ACCESS_KEY ?? process.env.VOLCANO_ACCESS_KEY_SECRET ?? "";
    }

    if (!accessKeyId || !secretAccessKey) {
      return {
        provider: "volcano",
        queryable: false,
        currency: "CNY",
        remaining: null,
        spent: null,
        details: {},
        message:
          "火山方舟推理 API Key 无法查询账号余额。请额外配置火山引擎费用中心 Access Key（AK/SK），或到火山控制台查看。",
      };
    }

    try {
      const balance = await queryVolcengineBalance({ accessKeyId, secretAccessKey });
      return {
        provider: "volcano",
        queryable: true,
        currency: "CNY",
        remaining: balance.available_balance || null,
        spent: null,
        details: {
          cash_balance: balance.cash_balance,
          arrears_balance: balance.arrears_balance,
          freeze_amount: balance.freeze_amount,
          account_id: balance.account_id,
        },
        message:
          "已用 IAM AK/SK 查询火山费用中心可用余额；按 API Key 的累计花费请到火山控制台账单查看。",
      };
    } catch (error) {
      return {
        provider: "volcano",
        queryable: false,
        currency: "CNY",
        remaining: null,
        spent: null,
        details: {},
        message: error instanceof Error ? error.message : "火山余额查询失败",
      };
    }
  }

  async setDefault(actor: AuthPrincipal, provider: string) {
    return this.upsert(actor, provider, { make_default: true, enabled: true });
  }

  /**
   * Resolve a Volcano Ark endpoint by role.
   * - user: 客人/AI 账户对话（与 model 同步）
   * - system_image / system_video: 经理建 AI 账号时的素材生产
   */
  async resolveVolcanoEndpoint(role: VolcanoEndpointRole): Promise<string | null> {
    await this.ensureSeedRows();
    const row = await this.prisma.llmProviderSetting.findUnique({
      where: { provider: "volcano" },
    });
    if (!row) return null;
    const endpoints = readVolcanoEndpoints(row.model, row.extra);
    const fromDb = endpoints[role]?.trim() || "";
    if (fromDb) return fromDb;
    if (role === "user") {
      return process.env.VOLCANO_MODEL?.trim() || null;
    }
    return null;
  }

  /**
   * 生图（系统端 · 图片/数字人形象）所需的方舟凭据：接入点 + Key + 地址。
   * 没配接入点或没有 Key 时返回 null，由调用方给出「请管理员先配置」的提示。
   */
  async resolveVolcanoImageCredentials(): Promise<{
    endpoint: string;
    apiKey: string;
    baseUrl: string;
  } | null> {
    const endpoint = await this.resolveVolcanoEndpoint("system_image");
    if (!endpoint) return null;
    const row = await this.prisma.llmProviderSetting.findUnique({
      where: { provider: "volcano" },
    });
    if (!row) return null;
    let apiKey = "";
    if (row.apiKeyCiphertext) {
      try {
        apiKey = decryptSecret(row.apiKeyCiphertext);
      } catch {
        this.logger.warn("failed to decrypt volcano api key");
      }
    }
    if (!apiKey) apiKey = process.env.VOLCANO_API_KEY ?? "";
    if (!apiKey) return null;
    const baseUrl = (process.env.VOLCANO_BASE_URL || row.baseUrl).replace(/\/$/, "");
    return { endpoint, apiKey, baseUrl };
  }

  /** Build runtime provider from DB (+ env bootstrap fallback). */
  async resolveRuntimeProvider(): Promise<LlmProvider> {
    // 对客对话高频；缓存过短会导致几乎每轮都查库重建 provider
    if (this.cache && Date.now() - this.cache.at < 60_000) {
      return this.cache.provider;
    }
    return this.refreshActiveProvider();
  }

  async refreshActiveProvider(): Promise<LlmProvider> {
    try {
      // 不要在热路径反复 upsert 种子行；仅查当前启用提供方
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
      void this.warmProvider(provider);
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

  /** 预热到方舟的 TLS/连接，避免首句对话承担握手成本 */
  private async warmProvider(provider: LlmProvider) {
    if (!(provider instanceof OpenAiCompatProvider)) return;
    try {
      await provider.warm();
    } catch (error) {
      this.logger.warn(
        `llm warm failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  private buildProvider(
    row: {
      provider: string;
      baseUrl: string;
      model: string;
      apiKeyCiphertext: string | null;
      enabled: boolean;
      extra?: unknown;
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

    // 客人对话始终走用户端接入点
    const userEndpoint =
      row.provider === "volcano"
        ? readVolcanoEndpoints(row.model, row.extra).user
        : row.model;
    const model = userEndpoint || envModel || "";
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
      // 关深度思考提速；fast 档需控制台开通，默认关掉避免 404 整轮掉本地兜底
      disableThinking: true,
      serviceTierFast: false,
    });
  }

  /**
   * 对客语音 ASR/TTS 鉴权 Key。
   * 不是 ep-* 对话接入点：`ark-` 开头走 openspeech `/plan/`（Agent Plan）；
   * 豆包语音控制台 UUID Key 走标准域 `/api/v3/tts|sauc/...`。
   */
  async resolveSpeechCredentials(): Promise<{ apiKey: string } | null> {
    try {
      await this.ensureSeedRows();
      const row = await this.prisma.llmProviderSetting.findUnique({
        where: { provider: "volcano" },
      });
      const extra = asRecord(row?.extra);
      let apiKey = "";
      const cipher = extra.speech_api_key_ciphertext;
      if (typeof cipher === "string" && cipher) {
        try {
          apiKey = decryptSecret(cipher);
        } catch {
          this.logger.warn("failed to decrypt volcano speech api key");
        }
      }
      if (!apiKey && process.env.VOLCANO_SPEECH_API_KEY) {
        apiKey = process.env.VOLCANO_SPEECH_API_KEY;
      }
      if (!apiKey && row?.apiKeyCiphertext) {
        try {
          apiKey = decryptSecret(row.apiKeyCiphertext);
        } catch {
          /* ignore */
        }
      }
      if (!apiKey && process.env.VOLCANO_API_KEY) {
        apiKey = process.env.VOLCANO_API_KEY;
      }
      if (!apiKey) return null;
      return { apiKey };
    } catch (error) {
      this.logger.warn(
        `resolveSpeechCredentials failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      return null;
    }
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
    const extra = asRecord(row.extra);
    const billingAk =
      typeof extra.billing_access_key_id === "string" ? extra.billing_access_key_id : "";
    const billingLast4 =
      typeof extra.billing_secret_access_key_last4 === "string"
        ? extra.billing_secret_access_key_last4
        : null;
    const billingConfigured =
      Boolean(billingAk && extra.billing_secret_access_key_ciphertext) ||
      this.envBillingPresent(row.provider);
    const speechLast4 =
      typeof extra.speech_api_key_last4 === "string" ? extra.speech_api_key_last4 : null;
    const speechConfigured =
      Boolean(extra.speech_api_key_ciphertext) ||
      Boolean(process.env.VOLCANO_SPEECH_API_KEY) ||
      Boolean(row.apiKeyCiphertext) ||
      this.envKeyPresent(row.provider);
    const publicExtra = { ...extra };
    delete publicExtra.billing_secret_access_key_ciphertext;
    delete publicExtra.billing_secret_access_key_last4;
    delete publicExtra.speech_api_key_ciphertext;
    delete publicExtra.speech_api_key_last4;
    if (billingAk) {
      publicExtra.billing_access_key_id_masked = maskSecret(billingAk.slice(-4));
      delete publicExtra.billing_access_key_id;
    }

    const endpoints =
      row.provider === "volcano" ? readVolcanoEndpoints(row.model, row.extra) : undefined;

    return {
      id: row.id,
      provider: row.provider,
      display_name: row.displayName,
      base_url: row.baseUrl,
      /** 兼容旧字段：等于用户端对话接入点 */
      model: endpoints?.user ?? row.model,
      endpoint_user: endpoints?.user ?? (row.provider === "volcano" ? row.model : undefined),
      endpoint_system_image: endpoints?.system_image,
      endpoint_system_video: endpoints?.system_video,
      api_key_configured: Boolean(row.apiKeyCiphertext) || this.envKeyPresent(row.provider),
      api_key_masked: maskSecret(row.apiKeyLast4) ?? (this.envKeyPresent(row.provider) ? "****env" : null),
      speech_api_key_configured: row.provider === "volcano" ? speechConfigured : false,
      speech_api_key_masked:
        row.provider === "volcano"
          ? maskSecret(speechLast4) ??
            (process.env.VOLCANO_SPEECH_API_KEY
              ? "****env"
              : this.envKeyPresent(row.provider)
                ? "****chat-key"
                : null)
          : null,
      billing_ak_configured: row.provider === "volcano" ? billingConfigured : false,
      billing_ak_masked:
        row.provider === "volcano"
          ? maskSecret(billingLast4) ?? (this.envBillingPresent(row.provider) ? "****env" : null)
          : null,
      enabled: row.enabled,
      is_default: row.isDefault,
      extra: publicExtra,
      updated_at: row.updatedAt.toISOString(),
    };
  }

  private envKeyPresent(provider: string) {
    if (provider === "volcano") return Boolean(process.env.VOLCANO_API_KEY);
    if (provider === "deepseek") return Boolean(process.env.DEEPSEEK_API_KEY);
    return false;
  }

  private envBillingPresent(provider: string) {
    if (provider !== "volcano") return false;
    return Boolean(
      process.env.VOLCANO_ACCESS_KEY_ID &&
        (process.env.VOLCANO_SECRET_ACCESS_KEY || process.env.VOLCANO_ACCESS_KEY_SECRET),
    );
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

function readExtraString(extra: Record<string, unknown>, key: string): string {
  const value = extra[key];
  return typeof value === "string" ? value.trim() : "";
}

function readVolcanoEndpoints(
  model: string,
  extra: unknown,
): Record<VolcanoEndpointRole, string> {
  const record = asRecord(extra);
  const user =
    readExtraString(record, VOLCANO_ENDPOINT_EXTRA_KEYS.user) || model.trim() || "";
  return {
    user,
    system_image: readExtraString(record, VOLCANO_ENDPOINT_EXTRA_KEYS.system_image),
    system_video: readExtraString(record, VOLCANO_ENDPOINT_EXTRA_KEYS.system_video),
  };
}
