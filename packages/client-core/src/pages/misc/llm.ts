import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t, tk } from "../../i18n";
import type { Session } from "../../session";

export type LlmProviderRow = {
  provider: string;
  display_name: string;
  base_url: string;
  model: string;
  endpoint_user?: string;
  endpoint_system_image?: string;
  endpoint_system_video?: string;
  api_key_configured: boolean;
  api_key_masked: string | null;
  speech_api_key_configured?: boolean;
  speech_api_key_masked?: string | null;
  billing_ak_configured?: boolean;
  billing_ak_masked?: string | null;
  enabled: boolean;
  is_default: boolean;
};

export type LlmUsageRow = {
  provider: string;
  queryable: boolean;
  currency: string | null;
  remaining: string | null;
  spent: string | null;
  message: string;
};

export type LlmDraft = {
  base_url: string;
  model: string;
  endpoint_user: string;
  endpoint_system_image: string;
  endpoint_system_video: string;
  api_key: string;
  speech_api_key: string;
  billing_access_key_id: string;
  billing_secret_access_key: string;
};

export type LlmDraftKey = keyof LlmDraft;

export function emptyLlmDraft(): LlmDraft {
  return {
    base_url: "",
    model: "",
    endpoint_user: "",
    endpoint_system_image: "",
    endpoint_system_video: "",
    api_key: "",
    speech_api_key: "",
    billing_access_key_id: "",
    billing_secret_access_key: "",
  };
}

export function llmDraftFromRow(row: LlmProviderRow): LlmDraft {
  return {
    base_url: row.base_url,
    model: row.model,
    endpoint_user: row.endpoint_user || row.model || "",
    endpoint_system_image: row.endpoint_system_image || "",
    endpoint_system_video: row.endpoint_system_video || "",
    api_key: "",
    speech_api_key: "",
    billing_access_key_id: "",
    billing_secret_access_key: "",
  };
}

/** 构造保存请求体：密钥类字段留空表示不改 */
export function buildLlmSaveBody(
  provider: string,
  draft: LlmDraft,
  makeDefault: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    base_url: draft.base_url,
    enabled: true,
    make_default: makeDefault,
  };
  if (provider === "volcano") {
    body.endpoint_user = draft.endpoint_user.trim();
    body.endpoint_system_image = draft.endpoint_system_image.trim();
    body.endpoint_system_video = draft.endpoint_system_video.trim();
    body.model = draft.endpoint_user.trim();
    if (draft.billing_access_key_id.trim()) {
      body.billing_access_key_id = draft.billing_access_key_id.trim();
    }
    if (draft.billing_secret_access_key.trim()) {
      body.billing_secret_access_key = draft.billing_secret_access_key.trim();
    }
    if (draft.speech_api_key.trim()) body.speech_api_key = draft.speech_api_key.trim();
  } else {
    body.model = draft.model;
  }
  if (draft.api_key.trim()) body.api_key = draft.api_key.trim();
  return body;
}

export const LLM_PAGE_TITLE = tk("大模型配置");
export const LLM_PAGE_INTRO = tk(
  "系统管理员和运营管理员可在这里配置火山方舟（豆包）和 DeepSeek。火山方舟请按用途填写不同接入点 ID（ep-xxxxxxxx）：用户端只用于对话，系统端用于经理建造 AI 账号时的形象/素材生产。DeepSeek 可查剩余余额；火山余额需另配费用中心 AK/SK。",
);

export type LlmFieldSpec = {
  key: LlmDraftKey;
  label: string;
  placeholder?: string;
  /** 密码型输入（密钥类） */
  secret: boolean;
};

/** 表单块：字段输入 或 说明文字，UI 按顺序渲染 */
export type LlmBlock =
  | { kind: "field"; spec: LlmFieldSpec; value: string }
  | { kind: "note"; text: string };

export type LlmProviderView = {
  provider: string;
  title: string;
  keyStatusText: string;
  /** mock 没有费用信息 */
  usageText: string | null;
  blocks: LlmBlock[];
  busy: boolean;
  /** 非 mock 才有探测/刷新费用 */
  canProbe: boolean;
};

export type LlmPageState = {
  title: string;
  intro: string;
  providers: LlmProviderView[];
  loading: boolean;
  error: string | null;
  message: string | null;
  setField: (provider: string, key: LlmDraftKey, value: string) => void;
  save: (provider: string) => Promise<void>;
  saveAsDefault: (provider: string) => Promise<void>;
  probe: (provider: string) => Promise<void>;
  refreshUsage: (provider: string) => Promise<void>;
};

function field(draft: LlmDraft, spec: LlmFieldSpec): LlmBlock {
  return { kind: "field", spec, value: draft[spec.key] };
}

function usageTextOf(bill: LlmUsageRow | undefined): string {
  if (!bill) return t("费用信息加载中…");
  if (!bill.queryable) return bill.message;
  return t("剩余：{remaining} {currency}；花费：{spent}", {
    remaining: bill.remaining ?? "—",
    currency: bill.currency ?? "",
    spent: bill.spent ?? t("接口未提供"),
  });
}

function blocksOf(row: LlmProviderRow, draft: LlmDraft): LlmBlock[] {
  const blocks: LlmBlock[] = [field(draft, { key: "base_url", label: "Base URL", secret: false })];
  if (row.provider === "volcano") {
    blocks.push({ kind: "note", text: t("Model / Endpoint 分类") });
    blocks.push(
      field(draft, {
        key: "endpoint_user",
        label: t("用户端 · 对话（AI 账户 ↔ 客人）"),
        placeholder: t("ep-xxxxxxxx（文本对话接入点，无需图/视频模型）"),
        secret: false,
      }),
      field(draft, {
        key: "endpoint_system_image",
        label: t("系统端 · 图片/数字人形象"),
        placeholder: t("ep-xxxxxxxx（经理建 AI 账号时生成形象）"),
        secret: false,
      }),
      field(draft, {
        key: "endpoint_system_video",
        label: t("系统端 · 视频素材"),
        placeholder: t("ep-xxxxxxxx（可选，相关视频素材）"),
        secret: false,
      }),
    );
    blocks.push({
      kind: "note",
      text: row.speech_api_key_configured
        ? t("对客语音鉴权（openspeech /plan，不是 ep 接入点） · 已配置：{masked}", {
            masked: row.speech_api_key_masked ?? "",
          })
        : t("对客语音鉴权（openspeech /plan，不是 ep 接入点） · 未单独配置时回落对话 Key（需已开通 Agent Plan 语音）"),
    });
    blocks.push(
      field(draft, {
        key: "speech_api_key",
        label: t("语音 API Key（留空不改；音色在生成 AI 账号时选择）"),
        placeholder: t("Agent Plan 语音可用的 Key"),
        secret: true,
      }),
    );
  } else {
    blocks.push(
      field(draft, {
        key: "model",
        label: "Model / Endpoint",
        placeholder: "deepseek-chat",
        secret: false,
      }),
    );
  }
  if (row.provider !== "mock") {
    blocks.push(field(draft, { key: "api_key", label: t("API Key（留空表示不改）"), secret: true }));
  }
  if (row.provider === "volcano") {
    blocks.push({
      kind: "note",
      text: row.billing_ak_configured
        ? t("费用查询 IAM AK（已配置：{masked}）", { masked: row.billing_ak_masked ?? "****" })
        : t("费用查询 IAM AK（可选）"),
    });
    blocks.push(
      field(draft, {
        key: "billing_access_key_id",
        label: t("Billing Access Key ID（留空不改）"),
        secret: false,
      }),
      field(draft, {
        key: "billing_secret_access_key",
        label: t("Billing Secret Access Key（留空不改）"),
        secret: true,
      }),
    );
  }
  return blocks;
}

/** 大模型供应商配置：列表/草稿/保存/探测/用量。密钥只在草稿里停留，保存后清空 */
export function useLlmPage(session: Session): LlmPageState {
  const api = useApi();
  const accessToken = session.accessToken;
  const [rows, setRows] = useState<LlmProviderRow[]>([]);
  const [usage, setUsage] = useState<Record<string, LlmUsageRow>>({});
  const [drafts, setDrafts] = useState<Record<string, LlmDraft>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadUsage = useCallback(
    async (providers: string[]) => {
      const entries = await Promise.all(
        providers
          .filter((provider) => provider !== "mock")
          .map(async (provider): Promise<[string, LlmUsageRow]> => {
            try {
              return [
                provider,
                await api<LlmUsageRow>(`/v1/system/llm-providers/${provider}/usage`),
              ];
            } catch (err) {
              return [
                provider,
                {
                  provider,
                  queryable: false,
                  currency: null,
                  remaining: null,
                  spent: null,
                  message: errorMessage(err, t("费用查询失败")),
                },
              ];
            }
          }),
      );
      // 刷新单个供应商时保留其余供应商的已有用量
      setUsage((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    },
    [api],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api<LlmProviderRow[]>("/v1/system/llm-providers");
      setRows(list);
      const next: Record<string, LlmDraft> = {};
      for (const row of list) next[row.provider] = llmDraftFromRow(row);
      setDrafts(next);
      setError(null);
      void loadUsage(list.map((row) => row.provider));
    } catch (err) {
      setError(errorMessage(err, t("加载失败")));
    } finally {
      setLoading(false);
    }
  }, [api, loadUsage]);

  useEffect(() => {
    void reload();
  }, [reload, accessToken]);

  async function persist(provider: string, makeDefault: boolean) {
    const draft = drafts[provider];
    if (!draft) return;
    setBusy(provider);
    setMessage(null);
    try {
      await api(`/v1/system/llm-providers/${provider}`, {
        method: "PUT",
        body: buildLlmSaveBody(provider, draft, makeDefault),
      });
      setMessage(makeDefault ? t("{provider} 已设为默认并启用", { provider }) : t("{provider} 已保存", { provider }));
      await reload();
    } catch (err) {
      setError(errorMessage(err, t("保存失败")));
    } finally {
      setBusy(null);
    }
  }

  async function probe(provider: string) {
    setBusy(provider);
    setMessage(null);
    try {
      const res = await api<{ ok: boolean; error?: string; sample_intent?: string }>(
        `/v1/system/llm-providers/${provider}/test`,
        { method: "POST" },
      );
      if (!res.ok) setError(res.error ?? t("探测失败"));
      else {
        setError(null);
        setMessage(t("探测成功：intent={intent}", { intent: res.sample_intent ?? "ok" }));
      }
      await reload();
    } catch (err) {
      setError(errorMessage(err, t("探测失败")));
    } finally {
      setBusy(null);
    }
  }

  function setField(provider: string, key: LlmDraftKey, value: string) {
    setDrafts((prev) => ({
      ...prev,
      [provider]: { ...(prev[provider] ?? emptyLlmDraft()), [key]: value },
    }));
  }

  const providers = rows.map((row): LlmProviderView => {
    const draft = drafts[row.provider] ?? emptyLlmDraft();
    return {
      provider: row.provider,
      title: [row.display_name, row.is_default ? t("当前默认") : "", row.enabled ? t("已启用") : t("未启用")]
        .filter(Boolean)
        .join(" · "),
      keyStatusText: row.api_key_configured
        ? t("推理密钥已配置：{masked}", { masked: row.api_key_masked ?? "" })
        : t("尚未配置推理密钥"),
      usageText: row.provider !== "mock" ? usageTextOf(usage[row.provider]) : null,
      blocks: blocksOf(row, draft),
      busy: busy === row.provider,
      canProbe: row.provider !== "mock",
    };
  });

  return {
    title: t(LLM_PAGE_TITLE),
    intro: t(LLM_PAGE_INTRO),
    providers,
    loading,
    error,
    message,
    setField,
    save: (provider) => persist(provider, false),
    saveAsDefault: (provider) => persist(provider, true),
    probe,
    refreshUsage: (provider) => loadUsage([provider]),
  };
}
