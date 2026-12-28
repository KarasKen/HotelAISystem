const { getDefaultConfig } = require("expo/metro-config");
const http = require("node:http");
const { URL } = require("node:url");

const path = require("node:path");

const config = getDefaultConfig(__dirname);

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

config.server = {
  ...config.server,
  // Expo SDK 54 在 Windows + pnpm workspace 下会把 Metro server root 指到仓库根，
  // Gradle 打 APK 时就会找不到 apps/mobile/index.js。
  ...(process.platform === "win32" ? { unstable_serverRoot: __dirname } : {}),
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
