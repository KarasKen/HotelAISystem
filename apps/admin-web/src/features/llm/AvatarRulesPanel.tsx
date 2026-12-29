import { useEffect, useState } from "react";
import { ApiClientError } from "@hotel/api-client";
import { api } from "../../lib/client";

type AvatarRules = {
  style_rule: string;
  turnaround_rule: string;
  canvas_width: number;
  canvas_height: number;
};

type AvatarRulesResponse = {
  rules: AvatarRules;
  defaults: AvatarRules;
  is_default: boolean;
  updated_at: string | null;
};

type Draft = { styleRule: string; turnaroundRule: string; width: string; height: string };

function draftOf(rules: AvatarRules): Draft {
  return {
    styleRule: rules.style_rule,
    turnaroundRule: rules.turnaround_rule,
    width: String(rules.canvas_width),
    height: String(rules.canvas_height),
  };
}

function sizeError(label: string, raw: string): string | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 512 || n > 4096) return `${label}需为 512~4096 之间的整数（像素）`;
  return null;
}

/**
 * AI 形象生成总规矩。只有系统管理员和运营管理员（总运营）能看、能改；
 * 子运营及以下后端直接 403，这里也不会渲染（由 App 按角色控制）。
 */
export function AvatarRulesPanel() {
  const [data, setData] = useState<AvatarRulesResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function apply(next: AvatarRulesResponse) {
    setData(next);
    setDraft(draftOf(next.rules));
  }

  useEffect(() => {
    api
      .request<AvatarRulesResponse>("GET", "/v1/system/avatar-rules")
      .then((res) => {
        apply(res);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiClientError && err.status === 403) {
          setError("仅系统管理员和运营管理员可查看、修改形象生成规矩。");
        } else {
          setError(err instanceof Error ? err.message : "加载失败");
        }
      });
  }, []);

  async function save() {
    if (!draft) return;
    setMessage(null);
    const invalid = sizeError("画布宽度", draft.width) ?? sizeError("画布高度", draft.height);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    try {
      const res = await api.request<AvatarRulesResponse>("PUT", "/v1/system/avatar-rules", {
        body: {
          style_rule: draft.styleRule,
          turnaround_rule: draft.turnaroundRule,
          canvas_width: Number(draft.width),
          canvas_height: Number(draft.height),
        },
      });
      apply(res);
      setError(null);
      setMessage("形象生成规矩已保存，之后新生成的形象按新规矩来");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!window.confirm("恢复为系统出厂默认规矩？你改过的内容会丢失。")) return;
    setBusy(true);
    setMessage(null);
    try {
      apply(await api.request<AvatarRulesResponse>("POST", "/v1/system/avatar-rules/reset"));
      setError(null);
      setMessage("已恢复出厂默认规矩");
    } catch (err) {
      setError(err instanceof Error ? err.message : "恢复失败");
    } finally {
      setBusy(false);
    }
  }

  const dirty =
    !!data &&
    !!draft &&
    (draft.styleRule !== data.rules.style_rule ||
      draft.turnaroundRule !== data.rules.turnaround_rule ||
      draft.width !== String(data.rules.canvas_width) ||
      draft.height !== String(data.rules.canvas_height));

  return (
    <section className="panel">
      <h2>AI 形象生成规矩</h2>
      <p className="muted">
        生成 AI 账号形象时，系统会把这里的「总规矩」放在提示词最前面，再接上该 AI 的人设描述。形象是素材不是插画，所以画风、画布尺寸、人物在画布里的位置都要统一。规矩与人设描述冲突时以规矩为准。修改只影响之后新生成的形象。仅系统管理员和运营管理员可见。
      </p>
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}
      {draft && data ? (
        <div className="provider">
          <p className="muted">
            {data.is_default
              ? "当前使用：系统出厂默认规矩"
              : `当前使用：自定义规矩（更新于 ${data.updated_at ? new Date(data.updated_at).toLocaleString() : "—"}）`}
          </p>
          <label>
            总规矩（画风 + 画布与构图，每次生成都放在提示词最前面）
            <textarea
              rows={18}
              value={draft.styleRule}
              onChange={(e) => setDraft({ ...draft, styleRule: e.target.value })}
            />
          </label>
          <label>
            三视图中间稿补充规矩（先出三视图锁定设计时追加；最终只取正面）
            <textarea
              rows={6}
              value={draft.turnaroundRule}
              onChange={(e) => setDraft({ ...draft, turnaroundRule: e.target.value })}
            />
          </label>
          <label>
            最终正面素材画布宽度（像素）
            <input
              type="number"
              min={512}
              max={4096}
              value={draft.width}
              onChange={(e) => setDraft({ ...draft, width: e.target.value })}
            />
          </label>
          <label>
            最终正面素材画布高度（像素）
            <input
              type="number"
              min={512}
              max={4096}
              value={draft.height}
              onChange={(e) => setDraft({ ...draft, height: e.target.value })}
            />
          </label>
          <p className="muted">
            画布 {draft.width} × {draft.height}
            {Number(draft.height) > 0 ? `（宽:高 ≈ ${(Number(draft.width) / Number(draft.height)).toFixed(2)}）` : ""}
            。总规矩里写的是 2:3 竖版，改尺寸时请保持比例一致。
          </p>
          <div className="row">
            <button type="button" disabled={busy || !dirty} onClick={() => void save()}>
              保存规矩
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void reset()}>
              恢复出厂默认
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
