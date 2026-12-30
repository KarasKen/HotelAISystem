import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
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

type BuildTarget = "pc" | "windows" | "android" | "ios";
type ReleasePlatform = "mobile" | "desktop" | "ios";

type BuildJob = {
  id: string;
  target: BuildTarget;
  status: "queued" | "running" | "succeeded" | "failed";
  version: string | null;
  verify_id: string | null;
  error: string | null;
  log: string;
};

type VerifyArtifact = {
  id: string;
  target: BuildTarget;
  platform: ReleasePlatform;
  version: string;
  file_name: string;
  size_bytes: number;
  created_at: string;
  download_url: string;
};

type BuildSnapshot = {
  running: boolean;
  jobs: BuildJob[];
  artifacts: VerifyArtifact[];
};

type BuildNotice = {
  kind: "ok" | "bad";
  text: string;
};

const TARGET_LABEL: Record<BuildTarget, string> = {
  pc: "Windows",
  windows: "Windows",
  android: "安卓",
  ios: "iOS",
};

export function AppReleasePage() {
  const [platform, setPlatform] = useState<ReleasePlatform>("mobile");
  const [published, setPublished] = useState<string | null>(null);
  const [version, setVersion] = useState("0.0.1");
  const [minVersion, setMinVersion] = useState("0.0.1");
  const [force, setForce] = useState(false);
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<"upload" | "verify">("verify");
  const [verifyId, setVerifyId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [buildNotice, setBuildNotice] = useState<BuildNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [buildBusy, setBuildBusy] = useState<BuildTarget | null>(null);
  const [snapshot, setSnapshot] = useState<BuildSnapshot>({ running: false, jobs: [], artifacts: [] });
  const handledJobs = useRef(new Set<string>());

  const verifyChoices = useMemo(
    () => snapshot.artifacts.filter((item) => item.platform === platform),
    [snapshot.artifacts, platform],
  );
  const activeJob = snapshot.jobs.find((job) => job.status === "queued" || job.status === "running") ?? null;

  async function loadLatest(nextPlatform: ReleasePlatform, isCancelled?: () => boolean) {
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

  async function loadBuilds(isCancelled?: () => boolean) {
    const next = await api.request<BuildSnapshot>("GET", "/v1/app/build");
    if (isCancelled?.()) return;
    setSnapshot(next);
    await settleFinishedJobs(next.jobs, isCancelled);
  }

  async function settleFinishedJobs(jobs: BuildJob[], isCancelled?: () => boolean) {
    const finished = jobs.filter((job) => job.status === "succeeded" || job.status === "failed");
    for (const job of finished) {
      if (handledJobs.current.has(job.id)) continue;
      handledJobs.current.add(job.id);
      const label = TARGET_LABEL[job.target];
      if (job.status === "failed") {
        const text = `${label}打包失败：${job.error || "没有打出安装包"}`;
        setBuildNotice({ kind: "bad", text });
        notifyBuild("打包失败", text);
      } else {
        const text = `${label} ${job.version ?? ""} 已放进验证区，可以下载测试。`.replace("  ", " ");
        setBuildNotice({ kind: "ok", text });
        notifyBuild("打包完成", text);
      }
      window.setTimeout(() => {
        void api
          .request("POST", "/v1/app/build/dismiss", { body: { id: job.id } })
          .then(() => loadBuilds(isCancelled))
          .catch((err: unknown) => {
            const text = err instanceof Error ? err.message : "清理打包任务失败";
            if (text.includes("没有这个打包任务")) {
              void loadBuilds(isCancelled);
              return;
            }
            handledJobs.current.delete(job.id);
            setBuildNotice({ kind: "bad", text });
          });
      }, 2500);
    }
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

  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      void loadBuilds(() => cancelled).catch((err: unknown) => {
        if (!cancelled) setMessage(err instanceof Error ? err.message : "读取验证区失败");
      });
    };
    tick();
    const timer = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!verifyChoices.some((item) => item.id === verifyId)) {
      setVerifyId(verifyChoices[0]?.id ?? "");
    }
  }, [verifyChoices, verifyId]);

  async function startBuild(target: BuildTarget) {
    setBuildBusy(target);
    setBuildNotice(null);
    setMessage(null);
    void askNotifyPermission();
    try {
      await api.request("POST", "/v1/app/build", { body: { target } });
      setBuildNotice({ kind: "ok", text: `已开始打包 ${TARGET_LABEL[target]}，完成后会出现在验证区。` });
      await loadBuilds();
    } catch (err) {
      const text = err instanceof Error ? err.message : "开始打包失败";
      setBuildNotice({ kind: "bad", text });
      notifyBuild("打包失败", text);
    } finally {
      setBuildBusy(null);
    }
  }

  async function publish(event: FormEvent) {
    event.preventDefault();
    const selected = verifyChoices.find((item) => item.id === verifyId);
    if (source === "upload" && !file) {
      setMessage("请选择安装包");
      return;
    }
    if (source === "verify" && !selected) {
      setMessage("请先在验证区打出一个安装包，或改成上传");
      return;
    }
    const publishVersion = source === "verify" && selected ? selected.version : version.trim();
    setBusy(true);
    setMessage(null);
    try {
      if (source === "upload" && file) {
        const uploaded = await authorizedFetch(
          `${getApiBaseUrl()}/v1/app/release/package?platform=${platform}&version=${encodeURIComponent(publishVersion)}`,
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
      }
      await api.request("POST", "/v1/app/release", {
        body: {
          platform,
          version: publishVersion,
          min_version: minVersion.trim(),
          force,
          notes: notes.trim() || undefined,
          verify_id: source === "verify" ? selected?.id : undefined,
        },
      });
      setFile(null);
      setNotes("");
      setMessage(`已发布 ${platformLabel(platform)} ${publishVersion}。登录页下载链接会改到这一版。`);
      await loadLatest(platform);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <h2>线上打包</h2>
        <p>打好的安装包先放进验证区，不会立刻给用户下载。请先用验证区的下载链接装上试一下，确认没问题再发布。</p>
        <div className="row">
          <button type="button" disabled={snapshot.running || Boolean(buildBusy)} onClick={() => void startBuild("windows")}>
            {buildBusy === "windows" ? "正在提交…" : "打包 Windows"}
          </button>
          <button type="button" disabled={snapshot.running || Boolean(buildBusy)} onClick={() => void startBuild("android")}>
            {buildBusy === "android" ? "正在提交…" : "打包安卓"}
          </button>
          <button type="button" className="secondary" disabled={snapshot.running || Boolean(buildBusy)} onClick={() => void startBuild("ios")}>
            打包 iOS
          </button>
        </div>
        {snapshot.running || activeJob ? <p>正在打包，请稍候。同一时间只打一个包。</p> : null}
        {activeJob ? (
          <p>
            正在打包：{TARGET_LABEL[activeJob.target]} · {jobStatusText(activeJob.status)}
          </p>
        ) : null}
        {activeJob?.log ? <pre className="build-log">{activeJob.log.slice(-1500)}</pre> : null}
        {buildNotice ? <p className={`build-notice ${buildNotice.kind}`}>{buildNotice.text}</p> : null}
      </section>

      <section className="panel">
        <h2>验证区</h2>
        <p>这里的安装包只用于下载测试。发布之后，用户登录页才会换成对应新版本。</p>
        {snapshot.artifacts.length === 0 ? <p>验证区还是空的。</p> : null}
        <ul className="verify-list">
          {snapshot.artifacts.map((item) => (
            <li key={item.id}>
              <strong>
                {TARGET_LABEL[item.target]} {item.version}
              </strong>
              <span>
                {item.file_name} · {Math.max(1, Math.round(item.size_bytes / 1024 / 1024))} MB
              </span>
              <a href={`${getApiBaseUrl()}${item.download_url}`}>下载测试</a>
            </li>
          ))}
        </ul>
      </section>

      <form className="panel" onSubmit={(event) => void publish(event)}>
        <h2>发布安装包</h2>
        <p>可以从验证区选一版发布，也可以继续上传本地安装包。发布后，已安装的新版本 App 会自己检查并自动下载。手机上仍需在系统提示里确认安装。登录页的下载链接也会改到这一版。</p>
        <p>
          {published
            ? `当前已发布 ${platformLabel(platform)} ${published}，下面已填好下一版 ${version}。`
            : `这一端还没有发布过，下面从 ${version} 开始。`}
        </p>
        <label>
          平台
          <select value={platform} onChange={(event) => setPlatform(event.target.value as ReleasePlatform)}>
            <option value="mobile">安卓</option>
            <option value="desktop">Windows</option>
            <option value="ios">iOS</option>
          </select>
        </label>
        <label>
          发布来源
          <select value={source} onChange={(event) => setSource(event.target.value as "upload" | "verify")}>
            <option value="verify">从验证区选择</option>
            <option value="upload">上传安装包</option>
          </select>
        </label>
        {source === "verify" ? (
          <label>
            验证区版本
            <select value={verifyId} onChange={(event) => setVerifyId(event.target.value)}>
              {verifyChoices.length === 0 ? <option value="">这一端验证区还没有安装包</option> : null}
              {verifyChoices.map((item) => (
                <option key={item.id} value={item.id}>
                  {TARGET_LABEL[item.target]} {item.version}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <label>
              版本号
              <input value={version} onChange={(event) => setVersion(event.target.value)} />
            </label>
            <label>
              安装包
              <input
                type="file"
                accept={platform === "mobile" ? ".apk" : platform === "ios" ? ".ipa" : ".exe"}
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </label>
          </>
        )}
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
        <button type="submit" disabled={busy}>
          {busy ? "正在发布…" : source === "verify" ? "发布验证区这一版" : "上传并发布"}
        </button>
        {message ? <p>{message}</p> : null}
      </form>
    </div>
  );
}

function platformLabel(platform: ReleasePlatform) {
  if (platform === "mobile") return "安卓";
  if (platform === "ios") return "iOS";
  return "Windows";
}

function jobStatusText(status: BuildJob["status"]) {
  if (status === "queued") return "排队中";
  if (status === "running") return "正在打包";
  if (status === "succeeded") return "已放进验证区";
  return "失败";
}

async function askNotifyPermission() {
  if (!("Notification" in window) || Notification.permission !== "default") return;
  try {
    await Notification.requestPermission();
  } catch {
    // 浏览器不让弹系统通知时，页面上的提示仍然保留。
  }
}

function notifyBuild(title: string, body: string) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body });
  } catch {
    // 系统通知失败时，仍以页面提示为准。
  }
}
