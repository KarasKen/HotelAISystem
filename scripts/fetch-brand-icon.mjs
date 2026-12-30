#!/usr/bin/env node
/**
 * 打包前向服务器取当前 App 图标。没有上传过就安静退出，安装包继续用工程里的默认图标。
 *
 *   node scripts/fetch-brand-icon.mjs --api http://192.168.1.23:3000 --png out.png --ico out.ico
 */
import fs from "node:fs";
import path from "node:path";

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : "";
}

const api = String(arg("--api") || "").replace(/\/$/, "");
const pngPath = arg("--png");
const icoPath = arg("--ico");
if (!api || !pngPath) {
  throw new Error("需要 --api 和 --png");
}

function pngToIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = 0;
  entry[1] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

try {
  const metaRes = await fetch(`${api}/v1/app/icon/meta`);
  if (!metaRes.ok) {
    console.log("服务器还没有 App 图标，打包沿用原来的图标");
    process.exit(0);
  }
  const meta = await metaRes.json();
  if (!meta?.available) {
    console.log("服务器还没有 App 图标，打包沿用原来的图标");
    process.exit(0);
  }
  const iconRes = await fetch(`${api}/v1/app/icon`);
  if (!iconRes.ok) {
    console.log("读取 App 图标失败，打包沿用原来的图标");
    process.exit(0);
  }
  const png = Buffer.from(await iconRes.arrayBuffer());
  if (png.length < 32 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    console.log("服务器上的 App 图标不是 PNG，打包沿用原来的图标");
    process.exit(0);
  }
  fs.mkdirSync(path.dirname(path.resolve(pngPath)), { recursive: true });
  fs.writeFileSync(pngPath, png);
  if (icoPath) {
    fs.mkdirSync(path.dirname(path.resolve(icoPath)), { recursive: true });
    fs.writeFileSync(icoPath, pngToIco(png));
  }
  console.log(`已取到 App 图标 ${meta.version || ""}`.trim());
} catch (err) {
  console.log(`连不上服务器取图标，打包沿用原来的图标：${err instanceof Error ? err.message : err}`);
  process.exit(0);
}
