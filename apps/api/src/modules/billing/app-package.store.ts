import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Request } from "express";
import { PersistenceError } from "../../common/persistence/errors";
import { ErrorReasonCode } from "@hotel/domain";

const PLATFORMS = new Set(["mobile", "desktop", "ios"]);
const VERSION = /^[0-9A-Za-z._-]{1,32}$/;
const MAX_BYTES = 250 * 1024 * 1024;

export type StoredPackage = { sha256: string; size: number; fileName: string; versionName?: string };

function rootDir() {
  if (process.env.APP_PACKAGE_DIR) return resolve(process.env.APP_PACKAGE_DIR);
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, "apps", "api", "package.json")) && existsSync(join(dir, "packages"))) {
      return join(dir, "data", "app-packages");
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(process.cwd(), "data", "app-packages");
}

function assertKey(platform: string, version: string) {
  if (!PLATFORMS.has(platform) || !VERSION.test(version)) {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "平台或版本号不正确");
  }
}

function paths(platform: string, version: string) {
  const dir = join(rootDir(), platform, version);
  const fileName = platform === "mobile" ? "app.apk" : platform === "ios" ? "app.ipa" : "setup.exe";
  return { dir, meta: join(dir, "package.json"), file: join(dir, fileName) };
}

function findAapt(): string | null {
  const roots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, "C:\\Android", join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk")];
  for (const root of roots) {
    if (!root) continue;
    const tools = join(root, "build-tools");
    if (!existsSync(tools)) continue;
    const versions = readdirSync(tools).sort().reverse();
    for (const ver of versions) {
      const exe = join(tools, ver, process.platform === "win32" ? "aapt.exe" : "aapt");
      if (existsSync(exe)) return exe;
    }
  }
  for (const candidate of ["/usr/bin/aapt", "/usr/local/bin/aapt"]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function readUtf16Z(buf: Buffer, start: number): string {
  let end = start;
  while (end + 1 < buf.length && !(buf[end] === 0 && buf[end + 1] === 0)) end += 2;
  return buf.subarray(start, end).toString("utf16le").trim();
}

/** Linux 等非 Windows 环境从 PE 资源里读电脑安装包版本。 */
function readPeProductVersion(filePath: string): string {
  const buf = readFileSync(filePath);
  for (const key of ["ProductVersion", "FileVersion"]) {
    const needle = Buffer.from(key, "utf16le");
    let from = 0;
    while (from < buf.length) {
      const idx = buf.indexOf(needle, from);
      if (idx < 0) break;
      let pos = idx + needle.length;
      if (pos + 1 < buf.length && buf[pos] === 0 && buf[pos + 1] === 0) pos += 2;
      pos = (pos + 3) & ~3;
      const value = readUtf16Z(buf, pos);
      if (/^\d+(\.\d+){1,3}/.test(value)) return normalizeVersionName(value);
      from = idx + 2;
    }
  }
  throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "读不到安装包内部版本号");
}

function normalizeVersionName(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.endsWith(".0") && trimmed.split(".").length === 4 ? trimmed.slice(0, -2) : trimmed;
}

/** 读安装包自己带的版本号。发布号必须和它一致，否则装完还会被当成旧版。 */
export function readPackageVersionName(platform: string, filePath: string): string {
  if (platform === "mobile") {
    const aapt = findAapt();
    if (!aapt) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "服务器找不到 aapt，无法核对安装包版本");
    const out = execFileSync(aapt, ["dump", "badging", filePath], { encoding: "utf8" });
    const match = out.match(/versionName='([^']+)'/);
    if (!match?.[1]) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "读不到安装包内部版本号");
    return normalizeVersionName(match[1]);
  }
  if (platform === "ios") {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "iOS 安装包下阶段再核对版本");
  }
  if (process.platform === "win32") {
    const escaped = filePath.replace(/'/g, "''");
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${escaped}').VersionInfo.ProductVersion`],
      { encoding: "utf8" },
    );
    const version = normalizeVersionName(out);
    if (!version) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "读不到安装包内部版本号");
    return version;
  }
  return readPeProductVersion(filePath);
}

export function readPackage(platform: string, version: string): (StoredPackage & { path: string }) | null {
  if (!PLATFORMS.has(platform) || !VERSION.test(version)) return null;
  const loc = paths(platform, version);
  if (!existsSync(loc.meta) || !existsSync(loc.file)) return null;
  const meta = JSON.parse(readFileSync(loc.meta, "utf8")) as StoredPackage;
  if (!meta.versionName) {
    try {
      meta.versionName = readPackageVersionName(platform, loc.file);
      writeFileSync(loc.meta, JSON.stringify(meta));
    } catch {
      /* 读不到内部版本时仍按发布号比较 */
    }
  }
  return { ...meta, path: loc.file };
}

export function openPackage(platform: string, version: string) {
  const stored = readPackage(platform, version);
  if (!stored) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "没有这个版本的安装包");
  return { ...stored, stream: createReadStream(stored.path) };
}

function packageFileName(platform: string) {
  if (platform === "mobile") return "HotelAISystem-mobile.apk";
  if (platform === "ios") return "HotelAISystem-ios.ipa";
  return "HotelAISystem-PC-Setup.exe";
}

function assertMagic(platform: string, body: Buffer) {
  if (platform === "mobile" || platform === "ios") {
    if (body.subarray(0, 2).toString() !== "PK") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, platform === "mobile" ? "请上传安卓安装包" : "请上传 iOS 安装包");
    }
    return;
  }
  if (body.subarray(0, 2).toString() !== "MZ") {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请上传 Windows 安装包");
  }
}

/** 把安装包字节写成正式发布文件。同一版本再传会覆盖。 */
export function savePackageBytes(platform: string, version: string, body: Buffer): StoredPackage {
  assertKey(platform, version);
  if (body.length > MAX_BYTES) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "安装包超过 250MB");
  if (body.length < 1024) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "安装包是空的");
  assertMagic(platform, body);
  const loc = paths(platform, version);
  mkdirSync(loc.dir, { recursive: true });
  writeFileSync(loc.file, body);
  let versionName = "";
  try {
    versionName = readPackageVersionName(platform, loc.file);
  } catch (err) {
    try {
      unlinkSync(loc.file);
    } catch {
      /* ignore */
    }
    throw err;
  }
  if (versionName !== version) {
    try {
      unlinkSync(loc.file);
    } catch {
      /* ignore */
    }
    throw new PersistenceError(
      ErrorReasonCode.VALIDATION_FAILED,
      `安装包内部版本是 ${versionName}，和填写的 ${version} 不一致`,
    );
  }
  const meta: StoredPackage = {
    sha256: createHash("sha256").update(body).digest("hex"),
    size: body.length,
    fileName: packageFileName(platform),
    versionName,
  };
  writeFileSync(loc.meta, JSON.stringify(meta));
  return meta;
}

export function savePackageFromFile(platform: string, version: string, filePath: string): StoredPackage {
  return savePackageBytes(platform, version, readFileSync(filePath));
}

/** 把请求体原样写成安装包。同一版本再传会覆盖。 */
export async function savePackage(platform: string, version: string, req: Request): Promise<StoredPackage> {
  assertKey(platform, version);
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > MAX_BYTES) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "安装包超过 250MB");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BYTES) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "安装包超过 250MB");
    chunks.push(buf);
  }
  return savePackageBytes(platform, version, Buffer.concat(chunks));
}
