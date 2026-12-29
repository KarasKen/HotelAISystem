import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = process.argv[2];

function bumpPatch(version) {
  const parts = String(version).split(".");
  const last = Number(parts[parts.length - 1]);
  if (!Number.isInteger(last) || last < 0) {
    throw new Error(`无法增加版本号 ${version}`);
  }
  parts[parts.length - 1] = String(last + 1);
  return parts.join(".");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function replaceJsonVersion(file, next) {
  const text = fs.readFileSync(file, "utf8");
  const updated = text.replace(/"version":\s*"[^"]+"/, `"version": "${next}"`);
  if (updated === text) throw new Error(`${file} 里没有 version`);
  fs.writeFileSync(file, updated);
}

if (target === "mobile") {
  const appPath = path.join(root, "apps/mobile/app.json");
  const app = readJson(appPath);
  const next = bumpPatch(app.expo.version);
  const versionCode = Number(app.expo.android?.versionCode ?? 1) + 1;
  app.expo.version = next;
  app.expo.android = { ...(app.expo.android ?? {}), versionCode };
  writeJson(appPath, app);
  replaceJsonVersion(path.join(root, "apps/mobile/package.json"), next);
  const authPath = path.join(root, "packages/client-core/src/auth.ts");
  const auth = fs.readFileSync(authPath, "utf8");
  const nextAuth = auth.replace(/export const CLIENT_APP_VERSION = "[^"]+"/, `export const CLIENT_APP_VERSION = "${next}"`);
  if (nextAuth === auth) throw new Error("CLIENT_APP_VERSION 没有改到");
  fs.writeFileSync(authPath, nextAuth);
  process.stdout.write(`mobile ${next} versionCode ${versionCode}\n`);
} else if (target === "desktop") {
  const pkgPath = path.join(root, "apps/desktop/package.json");
  const pkg = readJson(pkgPath);
  const next = bumpPatch(pkg.version);
  replaceJsonVersion(pkgPath, next);
  process.stdout.write(`desktop ${next}\n`);
} else {
  throw new Error("用法: node scripts/bump-app-version.mjs mobile|desktop");
}
