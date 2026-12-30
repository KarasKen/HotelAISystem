import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { PersistenceError } from "../../common/persistence/errors";
import { ErrorReasonCode } from "@hotel/domain";

export type VerifyTarget = "pc" | "windows" | "android" | "ios";

export type VerifyArtifact = {
  id: string;
  target: VerifyTarget;
  platform: "mobile" | "desktop" | "ios";
  version: string;
  fileName: string;
  sha256: string;
  size: number;
  createdAt: string;
  downloadToken: string;
};

export type BuildJobStatus = "queued" | "running" | "succeeded" | "failed";

export type BuildJob = {
  id: string;
  target: VerifyTarget;
  status: BuildJobStatus;
  version: string | null;
  verifyId: string | null;
  error: string | null;
  log: string;
  startedAt: string;
  finishedAt: string | null;
  pid?: number | null;
  logPath?: string | null;
  lastLogAt?: string | null;
};

type VerifyState = {
  jobs: BuildJob[];
  artifacts: VerifyArtifact[];
};

function rootDir() {
  if (process.env.APP_VERIFY_DIR) return resolve(process.env.APP_VERIFY_DIR);
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, "apps", "api", "package.json")) && existsSync(join(dir, "packages"))) {
      return join(dir, "data", "app-verify");
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(process.cwd(), "data", "app-verify");
}

function statePath() {
  return join(rootDir(), "state.json");
}

function readState(): VerifyState {
  const file = statePath();
  if (!existsSync(file)) return { jobs: [], artifacts: [] };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as VerifyState;
    return {
      jobs: Array.isArray(raw.jobs) ? raw.jobs : [],
      artifacts: Array.isArray(raw.artifacts) ? raw.artifacts : [],
    };
  } catch {
    return { jobs: [], artifacts: [] };
  }
}

function writeState(state: VerifyState) {
  mkdirSync(rootDir(), { recursive: true });
  writeFileSync(statePath(), `${JSON.stringify(state, null, 2)}\n`);
}

export function listBuildJobs(): BuildJob[] {
  return readState().jobs.slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function listVerifyArtifacts(): VerifyArtifact[] {
  return readState().artifacts.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function readBuildJob(id: string): BuildJob | null {
  return readState().jobs.find((job) => job.id === id) ?? null;
}

export function readVerifyArtifact(id: string): VerifyArtifact | null {
  return readState().artifacts.find((item) => item.id === id) ?? null;
}

export function upsertBuildJob(job: BuildJob) {
  const state = readState();
  const index = state.jobs.findIndex((row) => row.id === job.id);
  if (index >= 0) state.jobs[index] = job;
  else state.jobs.unshift(job);
  state.jobs = state.jobs.slice(0, 40);
  writeState(state);
}

export function deleteBuildJob(id: string) {
  const state = readState();
  const job = state.jobs.find((row) => row.id === id);
  if (!job) return null;
  if (job.status === "queued" || job.status === "running") {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "打包还在进行，不能清理这条任务");
  }
  state.jobs = state.jobs.filter((row) => row.id !== id);
  writeState(state);
  return job;
}

export function buildLogPath(jobId: string) {
  const dir = join(rootDir(), "logs");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${jobId}.log`);
}

export function artifactFilePath(artifact: VerifyArtifact) {
  return join(rootDir(), artifact.id, artifact.fileName);
}

export function saveVerifyArtifact(input: {
  target: VerifyTarget;
  platform: "mobile" | "desktop" | "ios";
  version: string;
  fileName: string;
  sourcePath: string;
}): VerifyArtifact {
  const body = readFileSync(input.sourcePath);
  if (body.length < 1024) {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "打包产物是空的");
  }
  const artifact: VerifyArtifact = {
    id: randomBytes(8).toString("hex"),
    target: input.target,
    platform: input.platform,
    version: input.version,
    fileName: input.fileName,
    sha256: createHash("sha256").update(body).digest("hex"),
    size: body.length,
    createdAt: new Date().toISOString(),
    downloadToken: randomBytes(18).toString("hex"),
  };
  const dir = join(rootDir(), artifact.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, artifact.fileName), body);
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(artifact, null, 2)}\n`);
  const state = readState();
  state.artifacts.unshift(artifact);
  state.artifacts = state.artifacts.slice(0, 60);
  writeState(state);
  return artifact;
}

export function openVerifyDownload(id: string, token: string) {
  const artifact = readVerifyArtifact(id);
  if (!artifact || artifact.downloadToken !== token) {
    throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "没有这个验证区安装包");
  }
  const file = artifactFilePath(artifact);
  if (!existsSync(file)) {
    throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "验证区安装包文件不在了");
  }
  return { ...artifact, stream: createReadStream(file) };
}

export function findProjectRoot() {
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, "apps", "api", "package.json")) && existsSync(join(dir, "scripts"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(process.cwd(), "..", "..");
}

export function latestPackOutput(fileName: string, newerThanIso?: string) {
  const dist = join(findProjectRoot(), "dist-packages");
  if (!existsSync(dist)) return null;
  const minTime = newerThanIso ? Date.parse(newerThanIso) - 5000 : 0;
  const dirs = readdirSync(dist)
    .filter((name) => name !== "正式版" && name !== "pc")
    .map((name) => join(dist, name))
    .filter((dir) => {
      const file = join(dir, fileName);
      if (!existsSync(file)) return false;
      if (!minTime) return true;
      return statSync(file).mtimeMs >= minTime;
    })
    .sort()
    .reverse();
  return dirs[0] ? join(dirs[0], fileName) : null;
}
