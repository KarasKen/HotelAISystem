import { useEffect, useState } from "react";
import { ApiClientError } from "@hotel/api-client";
import { api } from "../../lib/client";

type ProviderRow = {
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

type UsageRow = {
  provider: string;
  queryable: boolean;
  currency: string | null;
  remaining: string | null;
  spent: string | null;
  details: Record<string, unknown>;
  message: string;
};

type Draft = {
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

function emptyDraft(): Draft {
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

function draftFromRow(row: ProviderRow): Draft {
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

export function LlmProvidersPage() {
  const [rows, setRows] = useState<ProviderRow[]>([]);
  const [usage, setUsage] = useState<Record<string, UsageRow>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  async function reload() {
    try {
      const list = await api.request<ProviderRow[]>("GET", "/v1/system/llm-providers");
      setRows(list);
      const next: Record<string, Draft> = {};
      for (const row of list) {
        next[row.provider] = draftFromRow(row);
      }
      setDrafts(next);
      setError(null);
      void refreshUsage(list.map((row) => row.provider));
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        setError("仅系统管理员和运营管理员可配置大模型。");
      } else {
        setError(err instanceof Error ? err.message : "加载失败");
      }
    }
  }

  async function refreshUsage(providers: string[]) {
    const next: Record<string, UsageRow> = {};
    await Promise.all(
      providers
        .filter((provider) => provider !== "mock")
        .map(async (provider) => {
          try {
            next[provider] = await api.request<UsageRow>(
              "GET",
              `/v1/system/llm-providers/${provider}/usage`,
            );
          } catch (err) {
            next[provider] = {
              provider,
              queryable: false,
              currency: null,
              remaining: null,
              spent: null,
              details: {},
              message: err instanceof Error ? err.message : "费用查询失败",
            };
          }
        }),
    );
    setUsage(next);
  }

  useEffect(() => {
    void reload();
  }, []);

  async function save(provider: string, makeDefault = false) {
    const draft = drafts[provider];
    if (!draft) return;
    setBusy(provider);
    setMessage(null);
    try {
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
      await api.request("PUT", `/v1/system/llm-providers/${provider}`, { body });
      setMessage(makeDefault ? `${provider} 已设为默认并启用` : `${provider} 已保存`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(null);
    }
  }

  async function test(provider: string) {
    setBusy(provider);
    setMessage(null);
    try {
      const res = await api.request<{ ok: boolean; error?: string; sample_intent?: string }>(
        "POST",
        `/v1/system/llm-providers/${provider}/test`,
      );
      if (!res.ok) setError(res.error ?? "探测失败");
      else {
        setError(null);
        setMessage(`探测成功：intent=${res.sample_intent ?? "ok"}`);
      }
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "探测失败");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel">
      <h2>大模型配置</h2>
      <p className="muted">
        在这里配置火山方舟（豆包）和 DeepSeek。密钥只保存在服务端加密配置里，页面不会回传明文。火山方舟请按用途填写不同接入点
        ID（ep-xxxxxxxx）：用户端只用于对话，系统端用于经理建造 AI 账号时的形象/素材生产。DeepSeek 可用 API Key
        查剩余余额；火山余额需另配费用中心 AK/SK。
      </p>
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}
      {rows.map((row) => {
        const draft = drafts[row.provider] ?? emptyDraft();
        const bill = usage[row.provider];
        return (
          <div key={row.provider} className="provider">
            <h3>
              {row.display_name}
              {row.is_default ? <span className="badge">当前默认</span> : null}
              {row.enabled ? <span className="badge">已启用</span> : <span className="badge">未启用</span>}
            </h3>
            <p className="muted">
              {row.api_key_configured ? `推理密钥已配置：${row.api_key_masked}` : "尚未配置推理密钥"}
            </p>
            {row.provider !== "mock" ? (
              <p className="muted">
                {bill
                  ? bill.queryable
                    ? `剩余：${bill.remaining ?? "—"} ${bill.currency ?? ""}；花费：${bill.spent ?? "接口未提供"}`
                    : bill.message
                  : "费用信息加载中…"}
              </p>
            ) : null}
            <label>
              Base URL
              <input
                value={draft.base_url}
                onChange={(event) =>
                  setDrafts({ ...drafts, [row.provider]: { ...draft, base_url: event.target.value } })
                }
              />
            </label>
            {row.provider === "volcano" ? (
              <>
                <p className="muted" style={{ marginBottom: 0 }}>
                  Model / Endpoint 分类
                </p>
                <label>
                  用户端 · 对话（AI 账户 ↔ 客人）
                  <input
                    value={draft.endpoint_user}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [row.provider]: { ...draft, endpoint_user: event.target.value },
                      })
                    }
                    placeholder="ep-xxxxxxxx（文本对话接入点，无需图/视频模型）"
                  />
                </label>
                <label>
                  系统端 · 图片/数字人形象
                  <input
                    value={draft.endpoint_system_image}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [row.provider]: { ...draft, endpoint_system_image: event.target.value },
                      })
                    }
                    placeholder="ep-xxxxxxxx（经理建 AI 账号时生成形象）"
                  />
                </label>
                <label>
                  系统端 · 视频素材
                  <input
                    value={draft.endpoint_system_video}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [row.provider]: { ...draft, endpoint_system_video: event.target.value },
                      })
                    }
                    placeholder="ep-xxxxxxxx（可选，相关视频素材）"
                  />
                </label>
                <p className="muted">
                  对客语音鉴权（openspeech /plan，不是 ep）
                  {row.speech_api_key_configured
                    ? ` · 已配置：${row.speech_api_key_masked}`
                    : " · 未单独配置时回落对话 Key（需已开通语音）"}
                  ；音色在生成 AI 账号时选择
                </p>
                <label>
                  语音 API Key（留空不改）
                  <input
                    type="password"
                    value={draft.speech_api_key}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [row.provider]: { ...draft, speech_api_key: event.target.value },
                      })
                    }
                    autoComplete="off"
                  />
                </label>
              </>
            ) : (
              <label>
                Model / Endpoint
                <input
                  value={draft.model}
                  onChange={(event) =>
                    setDrafts({ ...drafts, [row.provider]: { ...draft, model: event.target.value } })
                  }
                  placeholder="deepseek-chat"
                />
              </label>
            )}
            {row.provider !== "mock" ? (
              <label>
                API Key（留空表示不改）
                <input
                  type="password"
                  value={draft.api_key}
                  onChange={(event) =>
                    setDrafts({ ...drafts, [row.provider]: { ...draft, api_key: event.target.value } })
                  }
                  autoComplete="off"
                />
              </label>
            ) : null}
            {row.provider === "volcano" ? (
              <>
                <p className="muted">
                  费用查询用的火山 IAM Access Key
                  {row.billing_ak_configured
                    ? `（已配置：${row.billing_ak_masked ?? "****"}）`
                    : "（可选，未配置则无法查余额）"}
                </p>
                <label>
                  Billing Access Key ID（留空不改）
                  <input
                    value={draft.billing_access_key_id}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [row.provider]: { ...draft, billing_access_key_id: event.target.value },
                      })
                    }
                    autoComplete="off"
                  />
                </label>
                <label>
                  Billing Secret Access Key（留空不改）
                  <input
                    type="password"
                    value={draft.billing_secret_access_key}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [row.provider]: { ...draft, billing_secret_access_key: event.target.value },
                      })
                    }
                    autoComplete="off"
                  />
                </label>
              </>
            ) : null}
            <div className="row">
              <button type="button" disabled={busy === row.provider} onClick={() => void save(row.provider)}>
                保存
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy === row.provider}
                onClick={() => void save(row.provider, true)}
              >
                设为默认并启用
              </button>
              {row.provider !== "mock" ? (
                <>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === row.provider}
                    onClick={() => void test(row.provider)}
                  >
                    探测调用
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy === row.provider}
                    onClick={() => void refreshUsage([row.provider])}
                  >
                    刷新费用
                  </button>
                </>
              ) : null}
            </div>
          </div>
        );
      })}
    </section>
  );
}
