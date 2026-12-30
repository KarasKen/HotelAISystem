#!/usr/bin/env node
/**
 * 核对安装包里实际写入的服务器地址。
 *
 *   node scripts/assert-package-api-url.mjs --kind apk --file path/to.apk --api https://karashotel.com
 *   node scripts/assert-package-api-url.mjs --kind pc --file path/to.exe --api https://karashotel.com
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : "";
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function includesUtf8(buf, text) {
  return Buffer.from(buf).includes(Buffer.from(text, "utf8"));
}

function readApkBundle(apk) {
  const extracted = spawnSync("tar", ["-xOf", apk, "assets/index.android.bundle"], {
    encoding: "buffer",
    maxBuffer: 80 * 1024 * 1024,
  });
  if (extracted.status === 0 && extracted.stdout && extracted.stdout.length > 0) {
    return extracted.stdout;
  }
  return fs.readFileSync(apk);
}

const kind = arg("--kind");
const file = arg("--file");
const api = arg("--api").replace(/\/$/, "");
if (!kind || !file || !api) fail("需要 --kind apk|pc --file --api");
if (!fs.existsSync(file)) fail(`找不到安装包: ${file}`);

if (kind === "apk") {
  const bundle = readApkBundle(file);
  if (!includesUtf8(bundle, api)) {
    fail(`安卓安装包没有写入本次服务器地址 ${api}`);
  }
  process.stdout.write(`APK 已写入 ${api}\n`);
} else if (kind === "pc") {
  const asarPath = file.endsWith(".asar")
    ? file
    : path.join(root, "dist-packages", "pc", "win-unpacked", "resources", "app.asar");
  if (!fs.existsSync(asarPath)) fail(`找不到电脑包 app.asar: ${asarPath}`);
  const asar = require("@electron/asar");
  const raw = asar.extractFile(asarPath, "server.json").toString("utf8");
  const json = JSON.parse(raw);
  const packed = String(json.serverUrl || "").replace(/\/$/, "");
  if (packed !== api) {
    fail(`电脑安装包服务器地址是 ${packed || "(空)"}，本次应为 ${api}`);
  }
  process.stdout.write(`PC 包已写入 ${api}\n`);
} else {
  fail("kind 只能是 apk 或 pc");
}
