import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Request } from "express";
import { PersistenceError } from "../../common/persistence/errors";
import { ErrorReasonCode } from "@hotel/domain";

const PLATFORMS = new Set(["mobile", "desktop"]);
const VERSION = /^[0-9A-Za-z._-]{1,32}$/;
const MAX_BYTES = 250 * 1024 * 1024;

export type StoredPackage = { sha256: string; size: number; fileName: string };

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
  return { dir, meta: join(dir, "package.json"), file: join(dir, platform === "mobile" ? "app.apk" : "setup.exe") };
}

export function readPackage(platform: string, version: string): (StoredPackage & { path: string }) | null {
  if (!PLATFORMS.has(platform) || !VERSION.test(version)) return null;
  const loc = paths(platform, version);
  if (!existsSync(loc.meta) || !existsSync(loc.file)) return null;
  const meta = JSON.parse(readFileSync(loc.meta, "utf8")) as StoredPackage;
  return { ...meta, path: loc.file };
}

export function openPackage(platform: string, version: string) {
  const stored = readPackage(platform, version);
  if (!stored) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "没有这个版本的安装包");
  return { ...stored, stream: createReadStream(stored.path) };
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
  if (size < 1024) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "安装包是空的");
  const body = Buffer.concat(chunks);
  const magic = platform === "mobile" ? body.subarray(0, 2).toString() === "PK" : body.subarray(0, 2).toString() === "MZ";
  if (!magic) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, platform === "mobile" ? "请上传安卓安装包" : "请上传 Windows 安装包");
  const loc = paths(platform, version);
  mkdirSync(loc.dir, { recursive: true });
  writeFileSync(loc.file, body);
  const meta: StoredPackage = {
    sha256: createHash("sha256").update(body).digest("hex"),
    size,
    fileName: platform === "mobile" ? "HotelAISystem-mobile.apk" : "HotelAISystem-PC-Setup.exe",
  };
  writeFileSync(loc.meta, JSON.stringify(meta));
  return meta;
}
