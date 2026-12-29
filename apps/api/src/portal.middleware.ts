import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextFunction, Request, Response as ExpressResponse } from "express";

function isApiPath(path: string): boolean {
  return (
    path.startsWith("/v1") ||
    path.startsWith("/health") ||
    path.startsWith("/metrics") ||
    path.startsWith("/socket.io")
  );
}

function portalDevBases(): string[] {
  const configured = process.env.PORTAL_DEV_URL ?? "http://localhost:5176";
  return [...new Set([configured, "http://localhost:5176", "http://[::1]:5176", "http://127.0.0.1:5176"])];
}

async function fetchPortal(originalUrl: string, accept: string): Promise<globalThis.Response> {
  let lastError: unknown;
  for (const base of portalDevBases()) {
    try {
      return await fetch(`${base}${originalUrl}`, {
        headers: {
          accept,
          "accept-encoding": "identity",
        },
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("portal dev server unreachable");
}

export function portalMiddleware() {
  const portalDist = resolve(__dirname, "../../portal-web/dist");
  const production = process.env.NODE_ENV === "production";

  return async (req: Request, res: ExpressResponse, next: NextFunction) => {
    if (isApiPath(req.path) || req.path.startsWith("/socket.io")) {
      next();
      return;
    }

    if (!production) {
      try {
        const upstream = await fetchPortal(
          req.originalUrl,
          typeof req.headers.accept === "string" ? req.headers.accept : "*/*",
        );
        res.status(upstream.status);
        const contentType = upstream.headers.get("content-type");
        if (contentType) res.setHeader("content-type", contentType);
        const cacheControl = upstream.headers.get("cache-control");
        if (cacheControl) res.setHeader("cache-control", cacheControl);
        res.send(Buffer.from(await upstream.arrayBuffer()));
        return;
      } catch {
        // Fall through to the built portal when the Vite server is not running.
      }
    }

    if (existsSync(portalDist)) {
      const file = resolve(portalDist, `.${req.path}`);
      if (req.path !== "/" && existsSync(file)) {
        res.sendFile(file);
        return;
      }
      res.sendFile(resolve(portalDist, "index.html"));
      return;
    }

    next();
  };
}
