#!/usr/bin/env node
/**
 * 线上打包：在服务器或本机打出安卓 / Windows 安装包，写入 --out。
 *
 *   node scripts/pack-online.mjs --target android|windows|pc --api https://karashotel.com --out /tmp/app.apk
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback = "") {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function run(command, args, opts = {}) {
  const result = spawnSync(command, args, {
    cwd: opts.cwd ?? root,
    env: { ...process.env, ...(opts.env ?? {}) },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    throw new Error(`命令失败: ${command} ${args.join(" ")}`);
  }
}

function which(name) {
  const cmd = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(cmd, [name], { encoding: "utf8", shell: process.platform === "win32" });
  return result.status === 0;
}

function copyDisplayNames() {
  fs.copyFileSync(path.join(root, "scripts", "app-display-names.json"), path.join(root, "apps", "desktop", "display-names.json"));
}

function bump(platform) {
  const out = spawnSync(process.execPath, [path.join(root, "scripts", "bump-app-version.mjs"), platform], {
    cwd: root,
    encoding: "utf8",
  });
  if (out.status !== 0) throw new Error(out.stderr || "版本号没有加上");
  const text = String(out.stdout || "").trim();
  const version = text.split(/\s+/)[1];
  if (!version) throw new Error("读不到本次版本号");
  return version;
}

function isJdk17(dir) {
  const bin = path.join(dir, "bin", process.platform === "win32" ? "java.exe" : "java");
  if (!fs.existsSync(bin)) return false;
  const release = path.join(dir, "release");
  if (fs.existsSync(release) && /JAVA_VERSION="17/.test(fs.readFileSync(release, "utf8"))) return true;
  const out = spawnSync(bin, ["-version"], { encoding: "utf8" });
  return /version "17/.test(`${out.stderr || ""}${out.stdout || ""}`);
}

function findJdk17() {
  const candidates = [
    process.env.JAVA_HOME,
    "/usr/lib/jvm/java-17-openjdk",
    "/usr/lib/jvm/java-17-openjdk-amd64",
    "C:\\Program Files\\Microsoft\\jdk-17.0.21.103-hotspot",
  ].filter(Boolean);
  if (process.platform === "win32") {
    for (const root of ["C:\\Program Files\\Microsoft", "C:\\Program Files\\Java", "C:\\Program Files\\Eclipse Adoptium"]) {
      if (!fs.existsSync(root)) continue;
      for (const name of fs.readdirSync(root)) {
        if (name.startsWith("jdk-17")) candidates.push(path.join(root, name));
      }
    }
  }
  for (const dir of candidates) {
    if (isJdk17(dir)) return dir;
  }
  return "";
}

function findAndroidSdk() {
  const candidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, "/opt/android-sdk", "C:\\Android"];
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, "platform-tools"))) return dir;
  }
  return "";
}

function clearMetroCache() {
  const mobileDir = path.join(root, "apps", "mobile");
  const dirs = [
    path.join(os.tmpdir(), "metro-cache"),
    path.join(mobileDir, ".metro"),
    path.join(root, "node_modules", ".cache", "metro"),
  ];
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (!fs.existsSync(os.tmpdir())) return;
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (name === "metro-cache" || name.startsWith("metro-") || name.startsWith("haste-map-")) {
      fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
    }
  }
}

function assertPackageApiUrl(kind, file, api) {
  run(process.execPath, [path.join(root, "scripts", "assert-package-api-url.mjs"), "--kind", kind, "--file", file, "--api", api]);
}

function packWindows(api, outFile) {
  if (process.platform !== "win32" && !which("wine") && !which("wine64")) {
    throw new Error("这台 Linux 服务器还没有 wine，暂时打不出 Windows 安装包");
  }
  const version = bump("desktop");
  run("pnpm", ["--filter", "@hotel/portal-web", "build"]);
  run(process.execPath, [path.join(root, "scripts", "ensure-desktop-icon.mjs")]);
  copyDisplayNames();
  const pngPath = path.join(root, "apps", "desktop", "brand-icon.png");
  const icoPath = path.join(root, "apps", "desktop", "brand-icon.ico");
  fs.rmSync(pngPath, { force: true });
  fs.rmSync(icoPath, { force: true });
  run(process.execPath, [path.join(root, "scripts", "fetch-brand-icon.mjs"), "--api", api, "--png", pngPath, "--ico", icoPath]);
  fs.writeFileSync(path.join(root, "apps", "desktop", "server.json"), `${JSON.stringify({ serverUrl: api }, null, 2)}\n`);
  run("pnpm", ["--filter", "@hotel/desktop", "pack"], { env: { CSC_IDENTITY_AUTO_DISCOVERY: "false" } });
  const setup = path.join(root, "dist-packages", "pc", "HotelAISystem-PC-Setup.exe");
  const found = fs.existsSync(setup)
    ? setup
    : walkFind(path.join(root, "dist-packages", "pc"), "HotelAISystem-PC-Setup.exe");
  if (!found) throw new Error("没有找到 PC 安装包 HotelAISystem-PC-Setup.exe");
  assertPackageApiUrl("pc", found, api);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.copyFileSync(found, outFile);
  process.stdout.write(`VERSION=${version}\n`);
}

function walkFind(dir, fileName) {
  if (!fs.existsSync(dir)) return "";
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const hit = walkFind(full, fileName);
      if (hit) return hit;
    } else if (name === fileName) {
      return full;
    }
  }
  return "";
}

function packAndroid(api, outFile) {
  const jdk = findJdk17();
  const sdk = findAndroidSdk();
  if (!jdk) throw new Error("线上打安卓包需要 JDK 17");
  if (!sdk) throw new Error("线上打安卓包需要 Android SDK，请设置 ANDROID_HOME");
  const version = bump("mobile");
  clearMetroCache();
  fs.rmSync(path.join(root, "apps", "mobile", "android", "app", "build", "generated"), { recursive: true, force: true });
  const brandPng = path.join(root, "apps", "mobile", "assets", "brand-icon.png");
  fs.rmSync(brandPng, { force: true });
  run(process.execPath, [path.join(root, "scripts", "fetch-brand-icon.mjs"), "--api", api, "--png", brandPng]);
  const appJson = path.join(root, "apps", "mobile", "app.json");
  const backup = `${appJson}.bak-pack`;
  if (fs.existsSync(brandPng)) {
    fs.copyFileSync(appJson, backup);
    run(process.execPath, [path.join(root, "scripts", "apply-mobile-brand-icon.mjs")]);
  }
  try {
    run("pnpm", ["exec", "expo", "prebuild", "--platform", "android"], {
      cwd: path.join(root, "apps", "mobile"),
      env: {
        EXPO_PUBLIC_API_BASE_URL: api,
        EXPO_NO_GIT_STATUS: "1",
        CI: "1",
        RCT_METRO_PORT: "8088",
        JAVA_HOME: jdk,
        ANDROID_HOME: sdk,
        ANDROID_SDK_ROOT: sdk,
      },
    });
    run(process.execPath, [path.join(root, "scripts", "apply-android-app-names.mjs")]);
  } finally {
    if (fs.existsSync(backup)) fs.renameSync(backup, appJson);
  }
  const androidDir = path.join(root, "apps", "mobile", "android");
  fs.writeFileSync(
    path.join(androidDir, "local.properties"),
    `sdk.dir=${sdk.replace(/\\/g, "\\\\")}\n`,
  );
  const gradlew = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
  run(gradlew, ["assembleRelease", "--no-daemon", "--no-parallel", "--max-workers=2"], {
    cwd: androidDir,
    env: {
      JAVA_HOME: jdk,
      ANDROID_HOME: sdk,
      ANDROID_SDK_ROOT: sdk,
      NODE_ENV: "production",
      RCT_METRO_PORT: "8088",
      CI: "1",
      EXPO_PUBLIC_API_BASE_URL: api,
    },
  });
  const apk = path.join(androidDir, "app", "build", "outputs", "apk", "release", "app-release.apk");
  if (!fs.existsSync(apk)) throw new Error("没有找到 Android 安装包");
  assertPackageApiUrl("apk", apk, api);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.copyFileSync(apk, outFile);
  process.stdout.write(`VERSION=${version}\n`);
}

const target = arg("--target");
const api = arg("--api").replace(/\/$/, "");
const outFile = arg("--out");
if (!api || !outFile) throw new Error("需要 --api 和 --out");
if (target === "ios") throw new Error("iOS 安装包下阶段再打包，线上服务器目前打不出苹果安装包");
if (target === "android") packAndroid(api, outFile);
else if (target === "windows" || target === "pc") packWindows(api, outFile);
else throw new Error("target 只能是 android / windows / pc / ios");
