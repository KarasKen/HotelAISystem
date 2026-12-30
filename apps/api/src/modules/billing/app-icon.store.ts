import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Request } from "express";
import sharp from "sharp";
import { PersistenceError } from "../../common/persistence/errors";
import { ErrorReasonCode } from "@hotel/domain";

const MAX_BYTES = 4 * 1024 * 1024;
const SIZE = 512;

export type StoredIcon = {
  version: string;
  sha256: string;
  size: number;
  updatedAt: string;
};

function rootDir() {
  if (process.env.APP_ICON_DIR) return resolve(process.env.APP_ICON_DIR);
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(join(dir, "apps", "api", "package.json")) && existsSync(join(dir, "packages"))) {
      return join(dir, "data", "app-icons");
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(process.cwd(), "data", "app-icons");
}

function paths() {
  const dir = rootDir();
  return { dir, meta: join(dir, "current.json"), file: join(dir, "current.png") };
}

export function readIconMeta(): StoredIcon | null {
  const loc = paths();
  if (!existsSync(loc.meta) || !existsSync(loc.file)) return null;
  return JSON.parse(readFileSync(loc.meta, "utf8")) as StoredIcon;
}

export function readIconFile(): { meta: StoredIcon; bytes: Buffer } | null {
  const meta = readIconMeta();
  if (!meta) return null;
  return { meta, bytes: readFileSync(paths().file) };
}

async function readBody(req: Request): Promise<Buffer> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > MAX_BYTES) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "图标超过 4MB");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BYTES) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "图标超过 4MB");
    chunks.push(buf);
  }
  if (size < 32) throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请上传一张图片");
  return Buffer.concat(chunks);
}

/** 收成 512 PNG，电脑和手机打包都能直接用。 */
export async function saveIcon(req: Request): Promise<StoredIcon> {
  const raw = await readBody(req);
  let png: Buffer;
  try {
    png = await sharp(raw).rotate().resize(SIZE, SIZE, { fit: "cover" }).png().toBuffer();
  } catch {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "这张图读不出来，请换 PNG、JPG 或 WebP");
  }
  const loc = paths();
  mkdirSync(loc.dir, { recursive: true });
  writeFileSync(loc.file, png);
  const meta: StoredIcon = {
    version: createHash("sha256").update(png).digest("hex").slice(0, 16),
    sha256: createHash("sha256").update(png).digest("hex"),
    size: png.length,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(loc.meta, JSON.stringify(meta));
  return meta;
}
