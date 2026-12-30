const { app, BrowserWindow, Menu, ipcMain, net, protocol, session } = require("electron");
const { createHash } = require("node:crypto");
const { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } = require("node:fs");
const { readFile } = require("node:fs/promises");
const { extname, join, normalize, sep } = require("node:path");
const { spawn } = require("node:child_process");

const DEFAULT_SERVER = "http://127.0.0.1:3000";
const DEFAULT_DISPLAY_NAME = "酒店服务平台";

function defaultIconPath() {
  const candidates = [join(__dirname, "icon.ico"), join(__dirname, "icon.png")];
  return candidates.find((file) => existsSync(file)) || null;
}

/**
 * 页面随安装包走，用自有协议打开，不再直接打开服务器上的网页：
 * - 服务器连不上时页面照常打开，登录态也不会丢；
 * - 局域网 http 地址不算安全来源，Chromium 不给麦克风，自有协议可以。
 */
const APP_ORIGIN = "hotel://app";
protocol.registerSchemesAsPrivileged([
  {
    scheme: "hotel",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

function userConfigPath() {
  return join(app.getPath("userData"), "server.json");
}

function packagedConfigPath() {
  return join(process.resourcesPath || __dirname, "server.json");
}

function localConfigPath() {
  return join(__dirname, "server.json");
}

function readJson(path) {
  try {
    if (!existsSync(path)) return null;
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return typeof raw.serverUrl === "string" ? raw.serverUrl : null;
  } catch {
    return null;
  }
}

function normalizeServerUrl(value) {
  const text = String(value || "").trim().replace(/\/$/, "");
  const url = new URL(text);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("服务器地址必须以 http:// 或 https:// 开头");
  }
  return url.origin;
}

function currentServerUrl() {
  const fromEnv = process.env.HOTEL_SERVER_URL;
  const candidates = [fromEnv, readJson(userConfigPath()), readJson(packagedConfigPath()), readJson(localConfigPath()), DEFAULT_SERVER];
  for (const item of candidates) {
    if (!item) continue;
    try {
      return normalizeServerUrl(item);
    } catch {
      /* try next */
    }
  }
  return DEFAULT_SERVER;
}

function saveServerUrl(value) {
  const serverUrl = normalizeServerUrl(value);
  mkdirSync(app.getPath("userData"), { recursive: true });
  writeFileSync(userConfigPath(), JSON.stringify({ serverUrl }, null, 2), "utf8");
  return serverUrl;
}

/** 安装包里在 portal/；开发时直接用网页端的构建产物 */
function portalDir() {
  const packaged = join(__dirname, "portal");
  return existsSync(packaged) ? packaged : join(__dirname, "../portal-web/dist");
}

async function servePortal(pathname) {
  const root = portalDir();
  const target = normalize(join(root, decodeURIComponent(pathname)));
  const isAsset = target.startsWith(root + sep) && extname(target) !== "" && existsSync(target);
  const file = isAsset ? target : join(root, "index.html");
  return new Response(await readFile(file), {
    headers: { "content-type": MIME[extname(file).toLowerCase()] || "application/octet-stream" },
  });
}

async function proxyToServer(request, url) {
  const headers = new Headers(request.headers);
  for (const name of ["host", "origin", "referer"]) headers.delete(name);
  try {
    return await net.fetch(`${currentServerUrl()}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      signal: request.signal,
      bypassCustomProtocolHandlers: true,
      ...(request.body ? { body: request.body, duplex: "half" } : {}),
    });
  } catch {
    // 页面把 502 当成「连不上服务器」，会显示断线提示并自动重连
    return Response.json({ message: "server unreachable" }, { status: 502 });
  }
}

function handleAppRequest(request) {
  const url = new URL(request.url);
  if (/^\/(v1|health)(\/|$)/.test(url.pathname)) return proxyToServer(request, url);
  return servePortal(url.pathname);
}

let mainWindow = null;
let currentDisplayName = DEFAULT_DISPLAY_NAME;
let currentIconPath = null;

function loadDisplayNames() {
  const candidates = [join(__dirname, "display-names.json"), join(__dirname, "../../scripts/app-display-names.json")];
  for (const file of candidates) {
    try {
      if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      /* 读不到就用内置名字 */
    }
  }
  return { "zh-CN": DEFAULT_DISPLAY_NAME };
}

function displayNameForLocale(locale) {
  const names = loadDisplayNames();
  const raw = String(locale || "").trim();
  if (names[raw]) return names[raw];
  const lower = raw.toLowerCase();
  if (lower.startsWith("zh-tw") || lower.startsWith("zh-hk") || lower.startsWith("zh-hant") || lower.startsWith("zh-mo")) {
    return names["zh-TW"] || DEFAULT_DISPLAY_NAME;
  }
  if (lower.startsWith("zh")) return names["zh-CN"] || DEFAULT_DISPLAY_NAME;
  const lang = lower.split("-")[0];
  if (lang === "in") return names.id || names.en || DEFAULT_DISPLAY_NAME;
  return names[lang] || names.en || names["zh-CN"] || DEFAULT_DISPLAY_NAME;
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

function shortcutDirs() {
  const dirs = [];
  try {
    dirs.push(app.getPath("desktop"));
  } catch {
    /* ignore */
  }
  const appData = process.env.APPDATA;
  const programData = process.env.PROGRAMDATA;
  if (appData) dirs.push(join(appData, "Microsoft", "Windows", "Start Menu", "Programs"));
  if (programData) dirs.push(join(programData, "Microsoft", "Windows", "Start Menu", "Programs"));
  return dirs;
}

function knownShortcutNames() {
  const names = new Set([DEFAULT_DISPLAY_NAME, currentDisplayName, "酒店服务平台"]);
  const map = loadDisplayNames();
  for (const value of Object.values(map)) {
    if (typeof value === "string" && value.trim()) names.add(value.trim());
  }
  return [...names];
}

function updateWindowsShortcuts(displayName, iconPath) {
  if (process.platform !== "win32") return;
  const exe = process.execPath;
  const icon = iconPath && existsSync(iconPath) ? iconPath : exe;
  for (const dir of shortcutDirs()) {
    if (!dir || !existsSync(dir)) continue;
    let entries = [];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    const hits = entries.filter((name) => name.toLowerCase().endsWith(".lnk") && knownShortcutNames().includes(name.slice(0, -4)));
    const targets = hits.length ? hits : existsSync(join(dir, `${displayName}.lnk`)) ? [`${displayName}.lnk`] : [];
    for (const file of targets) {
      const from = join(dir, file);
      const to = join(dir, `${displayName}.lnk`);
      const script = [
        "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([string]$args[0])",
        "if (-not $s.TargetPath) { $s.TargetPath = [string]$args[2] }",
        "$s.IconLocation = ([string]$args[3] + ',0')",
        "$s.Save()",
        "if ([string]$args[0] -ne [string]$args[1]) { Copy-Item -LiteralPath $args[0] -Destination $args[1] -Force; if (Test-Path -LiteralPath $args[0]) { Remove-Item -LiteralPath $args[0] -Force } }",
      ].join("; ");
      try {
        spawn("powershell.exe", ["-NoProfile", "-Command", script, from, to, exe, icon], {
          windowsHide: true,
          stdio: "ignore",
        });
      } catch {
        /* 快捷方式改不成也不挡开 App */
      }
    }
  }
}

function applyBrandChrome(iconPath) {
  currentDisplayName = displayNameForLocale(app.getLocale());
  if (iconPath) currentIconPath = iconPath;
  if (mainWindow) {
    mainWindow.setTitle(currentDisplayName);
    if (currentIconPath && existsSync(currentIconPath)) mainWindow.setIcon(currentIconPath);
  }
  updateWindowsShortcuts(currentDisplayName, currentIconPath);
}

function createWindow() {
  currentDisplayName = displayNameForLocale(app.getLocale());
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: currentDisplayName,
    ...(currentIconPath && existsSync(currentIconPath) ? { icon: currentIconPath } : {}),
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const menu = Menu.buildFromTemplate([
    {
      label: currentDisplayName,
      submenu: [
        { label: "设置服务器地址", click: () => openSetup() },
        { label: "重新加载", click: () => loadApp() },
        { type: "separator" },
        { role: "quit", label: "退出" },
      ],
    },
    {
      label: "查看",
      submenu: [{ role: "reload", label: "刷新" }, { role: "togglefullscreen", label: "全屏" }, { role: "toggleDevTools", label: "开发者工具" }],
    },
  ]);
  Menu.setApplicationMenu(menu);
  applyBrandChrome(currentIconPath);
  loadApp();
}

function openSetup() {
  if (!mainWindow) return;
  mainWindow.loadFile(join(__dirname, "setup.html"));
}

function loadApp() {
  if (!mainWindow) return;
  void mainWindow.loadURL(`${APP_ORIGIN}/`);
}

// 两个窗口共用一份登录态，刷新凭证会互相顶掉；重复打开时切到已有窗口
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(() => {
  protocol.handle("hotel", handleAppRequest);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "media" || permission === "microphone" || permission === "camera" || permission === "notifications");
  });

  ipcMain.on("hotel:server-url", (event) => {
    event.returnValue = currentServerUrl();
  });
  ipcMain.on("hotel:app-version", (event) => {
    event.returnValue = app.getVersion();
  });
  ipcMain.handle("hotel:open-server-settings", () => openSetup());
  ipcMain.handle("hotel:open-app", () => loadApp());
  ipcMain.handle("hotel:save-server-url", (_event, url) => {
    const saved = saveServerUrl(url);
    loadApp();
    return saved;
  });
  ipcMain.handle("hotel:apply-brand-icon", async (_event, icon) => {
    const raw = String(icon?.url || "");
    const url = raw.startsWith("http://") || raw.startsWith("https://") ? raw : `${currentServerUrl()}${raw.startsWith("/") ? raw : `/${raw}`}`;
    const res = await net.fetch(url, { bypassCustomProtocolHandlers: true });
    if (!res.ok) throw new Error("图标下载失败");
    const png = Buffer.from(await res.arrayBuffer());
    if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("图标不是 PNG");
    mkdirSync(app.getPath("userData"), { recursive: true });
    const ico = join(app.getPath("userData"), "brand-icon.ico");
    writeFileSync(ico, pngToIco(png));
    applyBrandChrome(ico);
  });
  ipcMain.handle("hotel:install-update", async (_event, pkg) => {
    const raw = String(pkg?.url || "");
    const url = raw.startsWith("http://") || raw.startsWith("https://") ? raw : `${currentServerUrl()}${raw}`;
    const res = await net.fetch(url, { bypassCustomProtocolHandlers: true });
    if (!res.ok) throw new Error("安装包下载失败");
    const body = Buffer.from(await res.arrayBuffer());
    if (body.subarray(0, 2).toString() !== "MZ") throw new Error("下载到的不是安装包");
    const expected = typeof pkg?.sha256 === "string" ? pkg.sha256.toLowerCase() : "";
    if (expected && createHash("sha256").update(body).digest("hex") !== expected) {
      throw new Error("安装包校验失败");
    }
    const file = join(app.getPath("temp"), "HotelAISystem-PC-Setup.exe");
    writeFileSync(file, body);
    spawn(file, [], { detached: true, stdio: "ignore" }).unref();
    app.quit();
  });

  const savedIcon = join(app.getPath("userData"), "brand-icon.ico");
  currentIconPath = existsSync(savedIcon) ? savedIcon : defaultIconPath();
  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
