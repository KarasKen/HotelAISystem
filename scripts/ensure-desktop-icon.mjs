#!/usr/bin/env node
/**
 * 用 PNG 生成 Windows 用的多尺寸 ICO。
 * 默认读 apps/desktop/icon.png，写出 apps/desktop/icon.ico。
 *
 *   node scripts/ensure-desktop-icon.mjs
 *   node scripts/ensure-desktop-icon.mjs --png apps/desktop/brand-icon.png --ico apps/desktop/brand-icon.ico
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const pngPath = path.resolve(root, arg("--png", path.join("apps", "desktop", "icon.png")));
const icoPath = path.resolve(root, arg("--ico", path.join("apps", "desktop", "icon.ico")));
const sizes = [16, 24, 32, 48, 64, 128, 256];

if (!fs.existsSync(pngPath)) {
  throw new Error(`找不到图标 PNG：${pngPath}`);
}

const images = [];
for (const size of sizes) {
  images.push(await sharp(pngPath).resize(size, size, { fit: "cover" }).png().toBuffer());
}

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

const entries = [];
let offset = 6 + 16 * images.length;
for (let i = 0; i < images.length; i += 1) {
  const size = sizes[i];
  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(images[i].length, 8);
  entry.writeUInt32LE(offset, 12);
  entries.push(entry);
  offset += images[i].length;
}

fs.mkdirSync(path.dirname(icoPath), { recursive: true });
fs.writeFileSync(icoPath, Buffer.concat([header, ...entries, ...images]));
console.log(`已生成 ${path.relative(root, icoPath)}`);
