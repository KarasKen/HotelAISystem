const { getDefaultConfig } = require("expo/metro-config");
const http = require("node:http");
const { URL } = require("node:url");

const path = require("node:path");

const config = getDefaultConfig(__dirname);

// Expo 会把 EXPO_PUBLIC_API_BASE_URL 写进 JS。Metro 默认缓存键不含这个地址，
// 先打局域网包再打发布版时，会把上次的局域网地址原样打进 APK。
const packedApi = String(process.env.EXPO_PUBLIC_API_BASE_URL || "")
  .trim()
  .replace(/\/$/, "");
config.cacheVersion = `${config.cacheVersion ?? "1"}|api:${packedApi || "unset"}`;

// 共享包 @hotel/client-core 以源码方式被引用，其自带的 node_modules/react 版本可能与本 App 不同。
// 必须让它和本 App 共用同一份 React，否则会出现「Invalid hook call」。
const SINGLETON_DEPS = ["react", "react-dom", "react-native"];
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const isSingleton = SINGLETON_DEPS.some(
    (name) => moduleName === name || moduleName.startsWith(`${name}/`),
  );
  const next = isSingleton
    ? { ...context, originModulePath: path.join(__dirname, "App.tsx") }
    : context;
  return (defaultResolveRequest ?? next.resolveRequest)(next, moduleName, platform);
};

const API_ORIGIN = "http://127.0.0.1:3000";

function shouldProxy(url) {
  return (
    url.startsWith("/v1") ||
    url.startsWith("/health") ||
    url.startsWith("/metrics") ||
    url.startsWith("/socket.io")
  );
}

function proxyToApi(req, res) {
  const target = new URL(req.url || "/", API_ORIGIN);
  const headers = { ...req.headers, host: target.host };
  delete headers["origin"];
  const upstream = http.request(
    target,
    { method: req.method, headers },
    (upRes) => {
      const outHeaders = { ...upRes.headers };
      // 同源代理后不必再回 CORS 头，避免浏览器纠结
      delete outHeaders["access-control-allow-origin"];
      delete outHeaders["access-control-allow-credentials"];
      res.writeHead(upRes.statusCode || 502, outHeaders);
      upRes.pipe(res);
    },
  );
  upstream.on("error", (error) => {
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json");
    }
    res.end(JSON.stringify({ message: `API proxy failed: ${error.message}` }));
  });
  req.pipe(upstream);
}

// Gradle 打 APK 时会跑 export:embed。这时仍要把 Metro 根目录钉在 apps/mobile，
// 否则 Windows 会从仓库根找 index.js，打包失败。
// 平时 expo start --web 不能钉这个根目录：网页会去要 /apps/mobile/index.bundle，
// HMR 再按 apps/mobile 解析就会崩，快速登录格子变空白。
const isNativeEmbed = process.argv.some((arg) => String(arg).includes("export:embed"));

config.server = {
  ...config.server,
  ...(process.platform === "win32" && isNativeEmbed ? { unstable_serverRoot: __dirname } : {}),
  enhanceMiddleware: (middleware) => {
    return (req, res, next) => {
      const url = req.url || "";
      if (shouldProxy(url.split("?")[0] ?? url)) {
        proxyToApi(req, res);
        return;
      }
      return middleware(req, res, next);
    };
  },
};

module.exports = config;
