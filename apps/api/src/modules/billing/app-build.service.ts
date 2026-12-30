import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { appBuildDismissSchema, appBuildStartSchema, parseContract } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import {
  buildLogPath,
  deleteBuildJob,
  findProjectRoot,
  latestPackOutput,
  listBuildJobs,
  listVerifyArtifacts,
  readBuildJob,
  saveVerifyArtifact,
  upsertBuildJob,
  type BuildJob,
  type VerifyTarget,
} from "./app-verify.store";

const BUILD_TIMEOUT_MS = 45 * 60 * 1000;
const BUILD_STALL_MS = 15 * 60 * 1000;
const LOG_KEEP = 8000;

@Injectable()
export class AppBuildService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppBuildService.name);
  private running = false;
  private currentJobId: string | null = null;
  private watchTimer: NodeJS.Timeout | null = null;
  private recoverTimer: NodeJS.Timeout | null = null;

  onModuleInit() {
    this.reconcile();
    this.recoverTimer = setInterval(() => this.reconcile(), 5000);
  }

  onModuleDestroy() {
    if (this.recoverTimer) clearInterval(this.recoverTimer);
    this.stopWatch();
  }

  snapshot() {
    this.reconcile();
    return {
      running: this.running || listBuildJobs().some((job) => job.status === "queued" || job.status === "running"),
      jobs: listBuildJobs().map((job) => this.publicJob(job)),
      artifacts: listVerifyArtifacts().map((item) => ({
        id: item.id,
        target: item.target,
        platform: item.platform,
        version: item.version,
        file_name: item.fileName,
        size_bytes: item.size,
        sha256: item.sha256,
        created_at: item.createdAt,
        download_url: `/v1/app/verify/download?id=${encodeURIComponent(item.id)}&token=${encodeURIComponent(item.downloadToken)}`,
      })),
    };
  }

  start(raw: unknown, apiBaseUrl: string) {
    const input = parseContract(appBuildStartSchema, raw, "请选择要打包的平台");
    if (input.target === "ios") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "iOS 安装包下阶段再打包，线上服务器目前打不出苹果安装包");
    }
    this.reconcile();
    if (this.running) {
      throw new PersistenceError(ErrorReasonCode.RATE_LIMITED, "已经有一个打包任务在进行，请等它结束");
    }
    const job: BuildJob = {
      id: randomBytes(8).toString("hex"),
      target: input.target,
      status: "queued",
      version: null,
      verifyId: null,
      error: null,
      log: "",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      pid: null,
      logPath: null,
      lastLogAt: new Date().toISOString(),
    };
    upsertBuildJob(job);
    this.running = true;
    this.currentJobId = job.id;
    void this.runJob(job, apiBaseUrl);
    return this.publicJob(job);
  }

  readJob(id: string) {
    const job = readBuildJob(id);
    if (!job) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "没有这个打包任务");
    return this.publicJob(job);
  }

  dismiss(raw: unknown) {
    const input = parseContract(appBuildDismissSchema, raw, "请指定要清理的打包任务");
    const job = deleteBuildJob(input.id);
    if (!job) return { id: input.id, dismissed: true };
    this.killJobProcess(job);
    return { id: job.id, dismissed: true };
  }

  private publicJob(job: BuildJob) {
    return {
      id: job.id,
      target: job.target,
      status: job.status,
      version: job.version,
      verify_id: job.verifyId,
      error: job.error,
      log: job.log,
      started_at: job.startedAt,
      finished_at: job.finishedAt,
    };
  }

  private reconcile() {
    for (const job of listBuildJobs()) {
      if (job.status !== "queued" && job.status !== "running") continue;
      if (this.currentJobId === job.id && this.running) continue;
      if (job.pid && isPidAlive(job.pid)) {
        this.resumeJob(job);
        continue;
      }
      this.failJob(job, job.pid ? "打包中断，进程已经不在了" : "打包中断，没有留下进行中的进程");
    }
    if (!this.running) {
      this.currentJobId = null;
    }
  }

  private resumeJob(job: BuildJob) {
    this.running = true;
    this.currentJobId = job.id;
    void this.finishResumed(job);
  }

  private async runJob(job: BuildJob, apiBaseUrl: string) {
    job.status = "running";
    job.lastLogAt = new Date().toISOString();
    upsertBuildJob(job);
    try {
      const result = await this.pack(job, apiBaseUrl, () => this.pullLog(job));
      const artifact = saveVerifyArtifact(result);
      job.status = "succeeded";
      job.version = artifact.version;
      job.verifyId = artifact.id;
      job.finishedAt = new Date().toISOString();
      job.pid = null;
      upsertBuildJob(job);
    } catch (err) {
      this.failJob(job, err instanceof Error ? err.message : "打包失败");
    } finally {
      this.killJobProcess(job);
      this.stopWatch();
      if (this.currentJobId === job.id) {
        this.running = false;
        this.currentJobId = null;
      }
    }
  }

  private async finishResumed(job: BuildJob) {
    try {
      await this.waitUntilDead(job);
      this.pullLog(job);
      const result = this.collectOutput(job);
      const artifact = saveVerifyArtifact(result);
      job.status = "succeeded";
      job.version = artifact.version;
      job.verifyId = artifact.id;
      job.finishedAt = new Date().toISOString();
      job.pid = null;
      upsertBuildJob(job);
    } catch (err) {
      this.failJob(job, err instanceof Error ? err.message : "打包失败");
    } finally {
      this.killJobProcess(job);
      this.stopWatch();
      if (this.currentJobId === job.id) {
        this.running = false;
        this.currentJobId = null;
      }
    }
  }

  private failJob(job: BuildJob, message: string) {
    const latest = readBuildJob(job.id) ?? job;
    if (latest.status === "succeeded" || latest.status === "failed") return;
    latest.status = "failed";
    latest.error = message.slice(0, 500);
    latest.finishedAt = new Date().toISOString();
    latest.pid = null;
    upsertBuildJob(latest);
    this.killJobProcess(job);
    this.logger.warn(`线上打包失败 ${latest.target}: ${latest.error}`);
  }

  private pack(
    job: BuildJob,
    apiBaseUrl: string,
    onLog: (chunk: string) => void,
  ): Promise<{ target: VerifyTarget; platform: "mobile" | "desktop"; version: string; fileName: string; sourcePath: string }> {
    const windows = job.target === "pc" || job.target === "windows";
    const fileName = windows ? "HotelAISystem-PC-Setup.exe" : "HotelAISystem-mobile.apk";
    const platform = windows ? "desktop" : "mobile";
    if (process.platform === "win32") {
      return this.packOnWindows(job, windows ? "pc" : "mobile", apiBaseUrl, fileName, platform, onLog);
    }
    return this.packOnline(job, apiBaseUrl, fileName, platform, onLog);
  }

  private packOnWindows(
    job: BuildJob,
    packTarget: "pc" | "mobile",
    apiBaseUrl: string,
    fileName: string,
    platform: "mobile" | "desktop",
    onLog: (chunk: string) => void,
  ) {
    const root = findProjectRoot();
    const script = join(root, "scripts", "pack-apps.ps1");
    return this.spawnAndCollect(
      job,
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Target", packTarget, "-ApiBaseUrl", apiBaseUrl, "-NonInteractive"],
      root,
      onLog,
    ).then(() => this.collectWindowsOutput(job, job.target, fileName, platform));
  }

  private packOnline(
    job: BuildJob,
    apiBaseUrl: string,
    fileName: string,
    platform: "mobile" | "desktop",
    onLog: (chunk: string) => void,
  ) {
    const root = findProjectRoot();
    const outDir = join(root, "tmp", "online-pack");
    mkdirSync(outDir, { recursive: true });
    const outFile = join(outDir, fileName);
    return this.spawnAndCollect(
      job,
      process.execPath,
      [join(root, "scripts", "pack-online.mjs"), "--target", job.target === "android" ? "android" : "windows", "--api", apiBaseUrl, "--out", outFile],
      root,
      onLog,
    ).then((output) => {
      if (!existsSync(outFile) || statSync(outFile).size < 1024) throw new Error("打包完成，但没有找到安装包文件");
      const match = output.match(/VERSION=([0-9A-Za-z._-]+)/);
      return {
        target: job.target,
        platform,
        version: match?.[1] || this.readBuiltVersion(platform),
        fileName,
        sourcePath: outFile,
      };
    });
  }

  private collectOutput(job: BuildJob): {
    target: VerifyTarget;
    platform: "mobile" | "desktop";
    version: string;
    fileName: string;
    sourcePath: string;
  } {
    const windows = job.target === "pc" || job.target === "windows";
    const fileName = windows ? "HotelAISystem-PC-Setup.exe" : "HotelAISystem-mobile.apk";
    const platform = windows ? "desktop" : "mobile";
    if (process.platform === "win32") {
      return this.collectWindowsOutput(job, job.target, fileName, platform);
    }
    const outFile = join(findProjectRoot(), "tmp", "online-pack", fileName);
    if (!existsSync(outFile) || statSync(outFile).mtimeMs < Date.parse(job.startedAt) - 5000) {
      throw new Error(lastErrorLine(job.log) || "打包中断，没有找到安装包文件");
    }
    return {
      target: job.target,
      platform,
      version: this.readBuiltVersion(platform),
      fileName,
      sourcePath: outFile,
    };
  }

  private collectWindowsOutput(
    job: BuildJob,
    target: VerifyTarget,
    fileName: string,
    platform: "mobile" | "desktop",
  ) {
    const sourcePath = latestPackOutput(fileName, job.startedAt);
    if (!sourcePath) throw new Error("打包完成，但没有找到安装包文件");
    return { target, platform, version: this.readBuiltVersion(platform), fileName, sourcePath };
  }

  private readBuiltVersion(platform: "mobile" | "desktop") {
    const root = findProjectRoot();
    if (platform === "desktop") {
      const pkg = JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")) as { version?: string };
      if (!pkg.version) throw new Error("读不到电脑安装包版本号");
      return pkg.version;
    }
    const app = JSON.parse(readFileSync(join(root, "apps", "mobile", "app.json"), "utf8")) as { expo?: { version?: string } };
    if (!app.expo?.version) throw new Error("读不到安卓安装包版本号");
    return app.expo.version;
  }

  private spawnAndCollect(
    job: BuildJob,
    command: string,
    args: string[],
    cwd: string,
    onLog: (chunk: string) => void,
  ) {
    const logPath = buildLogPath(job.id);
    writeFileSync(logPath, "");
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, RCT_METRO_PORT: process.env.RCT_METRO_PORT || "8088" },
      windowsHide: true,
    });
    if (!child.pid) throw new Error("打包进程没有启动起来");
    job.pid = child.pid;
    job.logPath = logPath;
    job.lastLogAt = new Date().toISOString();
    upsertBuildJob(job);

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const started = Date.now();
      const finish = (err?: Error, output?: string) => {
        if (settled) return;
        settled = true;
        this.stopWatch();
        if (err) reject(err);
        else resolve(output || "");
      };
      const take = (buf: Buffer) => {
        appendFileSync(logPath, buf);
        this.pullLog(job, onLog);
      };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      child.on("error", (err) => finish(err));
      child.on("close", (code) => {
        this.pullLog(job, onLog);
        const output = readLogFile(logPath);
        if (code === 0) finish(undefined, output);
        else finish(new Error(packFailMessage(output, code)));
      });
      this.watchTimer = setInterval(() => {
        this.pullLog(job, onLog);
        if (Date.now() - started > BUILD_TIMEOUT_MS) {
          this.killJobProcess(job);
          finish(new Error("打包超时，已停止"));
          return;
        }
        const last = Date.parse(job.lastLogAt || job.startedAt);
        if (Date.now() - last > BUILD_STALL_MS) {
          this.killJobProcess(job);
          finish(new Error("打包长时间没有新进度，已停止"));
          return;
        }
        if (job.pid && !isPidAlive(job.pid) && !settled) {
          this.pullLog(job, onLog);
          const output = readLogFile(logPath);
          if (child.exitCode === 0 || looksFinished(output)) finish(undefined, output);
          else finish(new Error(packFailMessage(output, child.exitCode)));
        }
      }, 1000);
    });
  }

  private waitUntilDead(job: BuildJob) {
    return new Promise<void>((resolve, reject) => {
      const started = Date.parse(job.startedAt) || Date.now();
      this.watchTimer = setInterval(() => {
        this.pullLog(job);
        if (Date.now() - started > BUILD_TIMEOUT_MS) {
          this.killJobProcess(job);
          this.stopWatch();
          reject(new Error("打包超时，已停止"));
          return;
        }
        const last = Date.parse(job.lastLogAt || job.startedAt);
        if (Date.now() - last > BUILD_STALL_MS) {
          this.killJobProcess(job);
          this.stopWatch();
          reject(new Error("打包长时间没有新进度，已停止"));
          return;
        }
        if (!job.pid || !isPidAlive(job.pid)) {
          this.stopWatch();
          resolve();
        }
      }, 1000);
    });
  }

  private pullLog(job: BuildJob, onLog?: (chunk: string) => void) {
    if (!job.logPath || !existsSync(job.logPath)) return;
    const text = readLogFile(job.logPath);
    const next = text.slice(-LOG_KEEP);
    if (next === job.log) return;
    job.log = next;
    job.lastLogAt = new Date().toISOString();
    upsertBuildJob(job);
    onLog?.(next);
  }

  private killJobProcess(job: BuildJob) {
    const pid = job.pid;
    if (pid) killTree(pid);
    job.pid = null;
  }

  private stopWatch() {
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
  }
}

function isPidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killTree(pid: number) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // 进程已经不在了
    }
  }
}

function readLogFile(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function looksFinished(output: string) {
  return output.includes("== 打包完成 ==") || output.includes("移动端安装包:") || /VERSION=/.test(output);
}

function lastErrorLine(output: string) {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const failed = [...lines].reverse().find((line) => /失败|error|Error|ERROR|Exception|timed out|超时|中断/.test(line));
  return (failed || "").slice(0, 500);
}

function packFailMessage(output: string, code: number | null) {
  const line = lastErrorLine(output);
  if (line) return line;
  if (code == null) return "打包中断，没有打出安装包";
  return `打包失败，进程已停止（退出码 ${code}）`;
}
