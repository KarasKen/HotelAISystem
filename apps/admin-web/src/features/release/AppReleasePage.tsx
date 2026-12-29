import { useState, type FormEvent } from "react";
import { mapHttpError } from "@hotel/api-client";
import { api, authorizedFetch, getApiBaseUrl } from "../../lib/client";

async function readErrorMessage(res: Response, fallback: string) {
  const text = await res.text();
  if (!text) return fallback;
  try {
    return mapHttpError(res.status, JSON.parse(text) as unknown).message;
  } catch {
    return text;
  }
}

export function AppReleasePage() {
  const [platform, setPlatform] = useState<"mobile" | "desktop">("mobile");
  const [version, setVersion] = useState("0.0.2");
  const [minVersion, setMinVersion] = useState("0.0.1");
  const [force, setForce] = useState(false);
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setMessage("请选择安装包");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const uploaded = await authorizedFetch(
        `${getApiBaseUrl()}/v1/app/release/package?platform=${platform}&version=${encodeURIComponent(version.trim())}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
          },
          body: file,
        },
      );
      if (!uploaded.ok) {
        throw new Error(await readErrorMessage(uploaded, "安装包上传失败"));
      }
      await api.request("POST", "/v1/app/release", {
        body: {
          platform,
          version: version.trim(),
          min_version: minVersion.trim(),
          force,
          notes: notes.trim() || undefined,
        },
      });
      setMessage(`已发布 ${platform === "mobile" ? "手机" : "电脑"} ${version.trim()}`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void publish(event)}>
      <h2>发布安装包</h2>
      <p>上传后，已安装的新版本 App 会自己检查。手机上仍需在系统提示里确认安装。版本号必须和安装包内部版本一致，打包时会自动加一号。</p>
      <label>
        平台
        <select value={platform} onChange={(event) => setPlatform(event.target.value as "mobile" | "desktop")}>
          <option value="mobile">手机</option>
          <option value="desktop">电脑</option>
        </select>
      </label>
      <label>
        版本号
        <input value={version} onChange={(event) => setVersion(event.target.value)} />
      </label>
      <label>
        最低可用版本
        <input value={minVersion} onChange={(event) => setMinVersion(event.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />
        必须更新
      </label>
      <label>
        说明
        <input value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      <label>
        安装包
        <input
          type="file"
          accept={platform === "mobile" ? ".apk" : ".exe"}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      <button type="submit" disabled={busy}>
        {busy ? "正在发布…" : "上传并发布"}
      </button>
      {message ? <p>{message}</p> : null}
    </form>
  );
}
