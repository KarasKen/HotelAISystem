import { useEffect, useState, type FormEvent } from "react";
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

function bumpPatch(version: string) {
  const parts = version.split(".");
  const last = Number(parts[parts.length - 1]);
  if (!Number.isInteger(last) || last < 0) return "0.0.1";
  parts[parts.length - 1] = String(last + 1);
  return parts.join(".");
}

type LatestRelease = {
  latest_version?: string;
  min_version?: string;
};

export function AppReleasePage() {
  const [platform, setPlatform] = useState<"mobile" | "desktop">("mobile");
  const [published, setPublished] = useState<string | null>(null);
  const [version, setVersion] = useState("0.0.1");
  const [minVersion, setMinVersion] = useState("0.0.1");
  const [force, setForce] = useState(false);
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadLatest(nextPlatform: "mobile" | "desktop", isCancelled?: () => boolean) {
    const res = await fetch(
      `${getApiBaseUrl()}/v1/app/release?platform=${encodeURIComponent(nextPlatform)}&version=0.0.0`,
    );
    if (!res.ok) throw new Error(await readErrorMessage(res, "读取当前发布版本失败"));
    const latest = (await res.json()) as LatestRelease;
    if (isCancelled?.()) return;
    const current = latest.latest_version && latest.latest_version !== "0.0.0" ? latest.latest_version : null;
    setPublished(current);
    setVersion(current ? bumpPatch(current) : "0.0.1");
    if (latest.min_version) setMinVersion(latest.min_version);
  }

  useEffect(() => {
    let cancelled = false;
    setPublished(null);
    setVersion("0.0.1");
    void loadLatest(platform, () => cancelled).catch((err: unknown) => {
      if (!cancelled) setMessage(err instanceof Error ? err.message : "读取当前发布版本失败");
    });
    return () => {
      cancelled = true;
    };
  }, [platform]);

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
      setFile(null);
      setNotes("");
      setMessage(`已发布 ${platform === "mobile" ? "手机" : "电脑"} ${version.trim()}`);
      await loadLatest(platform);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={(event) => void publish(event)}>
      <h2>发布安装包</h2>
      <p>上传后，已安装的新版本 App 会自己检查并自动下载。手机上仍需在系统提示里确认安装。版本号必须和安装包内部版本一致，打包时会自动加一号。</p>
      <p>
        {published
          ? `当前已发布 ${platform === "mobile" ? "手机" : "电脑"} ${published}，下面已填好下一版 ${version}。`
          : `这一端还没有发布过，下面从 ${version} 开始。`}
      </p>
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
