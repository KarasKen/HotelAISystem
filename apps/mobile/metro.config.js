const { getDefaultConfig } = require("expo/metro-config");
const http = require("node:http");
const { URL } = require("node:url");

const config = getDefaultConfig(__dirname);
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
