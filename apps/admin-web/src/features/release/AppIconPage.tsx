import { useEffect, useState, type FormEvent } from "react";
import { mapHttpError } from "@hotel/api-client";
import { authorizedFetch, getApiBaseUrl } from "../../lib/client";

type Meta = {
  available: boolean;
  version: string | null;
  updated_at: string | null;
  icon_url: string | null;
};

async function readErrorMessage(res: Response, fallback: string) {
  const text = await res.text();
  if (!text) return fallback;
  try {
    return mapHttpError(res.status, JSON.parse(text) as unknown).message;
  } catch {
    return text;
  }
}

export function AppIconPage() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const res = await fetch(`${getApiBaseUrl()}/v1/app/icon/meta`);
    const next = (await res.json()) as Meta;
    setMeta(next);
  }

  useEffect(() => {
    void reload().catch((err: unknown) => setMessage(err instanceof Error ? err.message : "加载失败"));
  }, []);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setMessage("请选择一张图片");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const uploaded = await authorizedFetch(`${getApiBaseUrl()}/v1/app/icon`, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!uploaded.ok) {
        throw new Error(await readErrorMessage(uploaded, "图标上传失败"));
      }
      setFile(null);
      await reload();
      setMessage("图标已更新。打开中的电脑 App 会换窗口和桌面快捷方式图标；手机打开 App 后登录页会换新图。手机桌面上那张图标要等装上带新图标的安装包才会变。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "上传失败");
    } finally {
      setBusy(false);
    }
  }

  const currentUrl =
    meta?.available && meta.icon_url ? `${getApiBaseUrl()}${meta.icon_url}` : null;

  return (
    <form className="panel" onSubmit={(event) => void publish(event)}>
      <h2>App 图标</h2>
      <p>
        系统管理员和运营管理员可以在这里更换图标。建议上传正方形 PNG。电脑端打开 App
        后会换窗口图标和桌面快捷方式；下次打包也会把这张图写进新安装包。
      </p>
      {meta == null ? (
        <p>正在读取当前图标…</p>
      ) : currentUrl ? (
        <p>
          当前图标
          <br />
          <img src={currentUrl} alt="当前 App 图标" width={96} height={96} style={{ borderRadius: 20, marginTop: 8 }} />
        </p>
      ) : (
        <p>还没有上传过图标。</p>
      )}
      {preview ? (
        <p>
          即将上传
          <br />
          <img src={preview} alt="待上传图标预览" width={96} height={96} style={{ borderRadius: 20, marginTop: 8 }} />
        </p>
      ) : null}
      <label>
        新图标
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "正在上传…" : "上传并启用"}
      </button>
      {message ? <p>{message}</p> : null}
    </form>
  );
}
