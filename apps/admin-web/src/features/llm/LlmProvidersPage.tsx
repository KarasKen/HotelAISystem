import { useEffect, useState } from "react";
import { ApiClientError } from "@hotel/api-client";
import { api } from "../../lib/client";

type ProviderRow = {
  provider: string;
  display_name: string;
  base_url: string;
  model: string;
  api_key_configured: boolean;
  api_key_masked: string | null;
  enabled: boolean;
  is_default: boolean;
};

export function LlmProvidersPage() {
  const [rows, setRows] = useState<ProviderRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<
    Record<string, { base_url: string; model: string; api_key: string }>
  >({});

  async function reload() {
    try {
      const list = (await api.request<ProviderRow[]>("GET", "/v1/system/llm-providers")) as ProviderRow[];
      setRows(list);
      const next: typeof drafts = {};
      for (const r of list) {
        next[r.provider] = {
          base_url: r.base_url,
          model: r.model,
          api_key: "",
        };
      }
      setDrafts(next);
      setError(null);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 403) {
        setError("仅系统/运营管理员可配置大模型。");
      } else {
        setError(err instanceof Error ? err.message : "加载失败");
      }
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function save(provider: string, makeDefault = false) {
    const d = drafts[provider];
    if (!d) return;
    setBusy(provider);
    try {
      await api.request("PUT", `/v1/system/llm-providers/${provider}`, {
        body: {
          base_url: d.base_url,
          model: d.model,
          ...(d.api_key.trim() ? { api_key: d.api_key.trim() } : {}),
          enabled: true,
          make_default: makeDefault,
        },
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(null);
    }
  }

  async function test(provider: string) {
    setBusy(provider);
    try {
      const res = await api.request<{ ok: boolean; error?: string; sample_intent?: string }>(
        "POST",
        `/v1/system/llm-providers/${provider}/test`,
      );
      if (!res.ok) setError(res.error ?? "探测失败");
      else setError(null);
      await reload();
      window.alert(res.ok ? `探测成功：intent=${res.sample_intent}` : `探测失败：${res.error}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "探测失败");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section>
      <h2>大模型供应商（系统管理员）</h2>
      <p>先接火山方舟与 DeepSeek；密钥由管理员配置，接口永不回传明文。</p>
      {error ? <p>{error}</p> : null}
      <ul>
        {rows.map((r) => {
          const d = drafts[r.provider] ?? { base_url: "", model: "", api_key: "" };
          return (
            <li key={r.provider} style={{ marginBottom: 24 }}>
              <h3>
                {r.display_name}（{r.provider}）
                {r.is_default ? " · 当前默认" : ""}
                {r.api_key_configured ? ` · 密钥 ${r.api_key_masked}` : " · 未配置密钥"}
              </h3>
              <label>
                Base URL
                <input
                  value={d.base_url}
                  onChange={(e) =>
                    setDrafts({ ...drafts, [r.provider]: { ...d, base_url: e.target.value } })
                  }
                  style={{ width: "100%" }}
                />
              </label>
              <label>
                Model / Endpoint
                <input
                  value={d.model}
                  onChange={(e) =>
                    setDrafts({ ...drafts, [r.provider]: { ...d, model: e.target.value } })
                  }
                  placeholder={r.provider === "volcano" ? "ep-xxxxxxxx" : "deepseek-chat"}
                  style={{ width: "100%" }}
                />
              </label>
              {r.provider !== "mock" && (
                <label>
                  API Key（留空表示不改）
                  <input
                    type="password"
                    value={d.api_key}
                    onChange={(e) =>
                      setDrafts({ ...drafts, [r.provider]: { ...d, api_key: e.target.value } })
                    }
                    autoComplete="off"
                    style={{ width: "100%" }}
                  />
                </label>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button type="button" disabled={busy === r.provider} onClick={() => void save(r.provider)}>
                  保存
                </button>
                <button
                  type="button"
                  disabled={busy === r.provider}
                  onClick={() => void save(r.provider, true)}
                >
                  设为默认并启用
                </button>
                {r.provider !== "mock" && (
                  <button type="button" disabled={busy === r.provider} onClick={() => void test(r.provider)}>
                    探测调用
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
