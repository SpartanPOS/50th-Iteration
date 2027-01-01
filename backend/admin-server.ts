import { serve } from "bun";
import { realpath, stat } from "fs/promises";
import path from "path";
import "reflect-metadata";
import { applySecurityHeaders } from "./auth/middleware.ts";
import { FeatureController } from "./controllers/features.controller.ts";
import { ModulesController } from "./controllers/modules.controller.ts";
import { RbacController } from "./controllers/rbac.controller.ts";
import { UserController } from "./controllers/users.controller.ts";
import { log } from "./logger.ts";
import { createRequestHandler, type RouterLogger } from "./router.ts";

export const DEFAULT_ADMIN_HOST = process.env.ADMIN_HOST?.trim() || "127.0.0.1";
export const DEFAULT_ADMIN_PORT = Number(process.env.ADMIN_PORT || 3001);
export const DEFAULT_ADMIN_DIST_DIR = path.resolve(import.meta.dir, "..", "admin", "dist");

export function getDefaultAdminAllowedOrigins(
    host: string = DEFAULT_ADMIN_HOST,
    port: number = DEFAULT_ADMIN_PORT
): string[] {
    if (process.env.ADMIN_CORS_ALLOWED_ORIGINS) {
        return process.env.ADMIN_CORS_ALLOWED_ORIGINS.split(",")
            .map((o) => o.trim())
            .filter(Boolean);
    }
    return [
        `http://${host}:${port}`,
        `http://127.0.0.1:${port}`,
        `http://localhost:${port}`,
        "http://127.0.0.1:5174",
        "http://localhost:5174",
    ];
}

const MIME_TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".map": "application/json; charset=utf-8",
};

function getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_TYPES[ext] ?? "application/octet-stream";
}

function isInsideDirectory(rootDir: string, targetPath: string): boolean {
    const rel = path.relative(rootDir, targetPath);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function resolveSafeStaticFile(
    staticDirReal: string,
    rawPathname: string
): Promise<{ filePath: string; isHashedAsset: boolean } | null> {
    let decoded: string;
    try {
        decoded = decodeURIComponent(rawPathname);
    } catch {
        return null;
    }

    if (decoded.includes("\0") || decoded.includes("\\")) {
        return null;
    }

    const stripped = decoded.replace(/^\/+/, "");
    if (!stripped) {
        return null;
    }

    const segments = stripped.split("/");
    if (segments.some((seg) => seg === ".." || seg === "." || seg.startsWith("."))) {
        return null;
    }

    const candidate = path.resolve(staticDirReal, stripped);
    if (!isInsideDirectory(staticDirReal, candidate)) {
        return null;
    }

    try {
        const info = await stat(candidate);
        if (!info.isFile()) return null;
        const realCandidate = await realpath(candidate);
        if (!isInsideDirectory(staticDirReal, realCandidate)) {
            return null;
        }
        return {
            filePath: realCandidate,
            isHashedAsset: stripped.startsWith("assets/"),
        };
    } catch {
        return null;
    }
}

function buildNotBuiltHtml(): string {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SpartanPOS Module Manager</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { max-width: 520px; background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 28px; }
    h1 { margin: 0 0 10px; font-size: 20px; color: #fff; }
    p { margin: 0 0 12px; color: #cbd5e1; line-height: 1.5; font-size: 14px; }
    code { background: #0f172a; border: 1px solid #334155; padding: 2px 6px; border-radius: 6px; color: #818cf8; }
  </style>
</head>
<body>
  <div class="card">
    <h1>SpartanPOS Module Manager API is running</h1>
    <p>The production Admin UI bundle has not been built yet.</p>
    <p>Build it with <code>bun run build:admin</code> to serve the UI directly here, or launch the Vite dev server with <code>bun run dev:admin</code>.</p>
  </div>
</body>
</html>`;
}

export interface AdminRequestHandlerOptions {
    staticDir?: string;
    allowedOrigins?: string[];
    logger?: RouterLogger;
}

/**
 * Creates the isolated Admin Server HTTP handler:
 * - `/api/health`: public liveness probe
 * - `/api/*`: ModulesController, FeatureController, UserController, RbacController
 * - Everything else (GET/HEAD): hardened static SPA serving from `admin/dist/`
 */
export function createAdminRequestHandler(
    options: AdminRequestHandlerOptions = {}
): (req: Request) => Promise<Response> {
    const allowedOrigins = options.allowedOrigins ?? getDefaultAdminAllowedOrigins();
    const staticDir = options.staticDir ?? DEFAULT_ADMIN_DIST_DIR;

    const apiHandler = createRequestHandler(
        [UserController, ModulesController, FeatureController, RbacController],
        options.logger,
        {
            apiPrefix: "/api",
            allowedOrigins,
            isAdminServer: true,
        }
    );

    return async (req: Request): Promise<Response> => {
        const origin = req.headers.get("Origin");
        const url = new URL(req.url);
        const pathname = url.pathname;

        // Public health probe on the admin listener
        if (pathname === "/api/health" && (req.method === "GET" || req.method === "HEAD")) {
            return applySecurityHeaders(
                Response.json(
                    {
                        ok: true,
                        service: "spartan-module-manager",
                        timestamp: new Date().toISOString(),
                    },
                    { status: 200 }
                ),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                    isAuthResponse: true,
                }
            );
        }

        // Route all /api/* requests through the authenticated RBAC router
        if (pathname === "/api" || pathname.startsWith("/api/")) {
            return apiHandler(req);
        }

        if (req.method !== "GET" && req.method !== "HEAD") {
            return applySecurityHeaders(
                Response.json({ error: "Method Not Allowed" }, { status: 405 }),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                    isAuthResponse: true,
                }
            );
        }

        // Block suspicious traversal patterns immediately (inspect raw req.url before WHATWG URL normalization)
        const rawUrlPath = req.url.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/, "").split(/[?#]/)[0] ?? "";
        if (
            rawUrlPath.includes("..") ||
            rawUrlPath.includes("%2e") ||
            rawUrlPath.includes("%2E") ||
            rawUrlPath.includes("\\") ||
            rawUrlPath.includes("%5c") ||
            rawUrlPath.includes("%5C") ||
            pathname.includes("..") ||
            pathname.includes("\\")
        ) {
            return applySecurityHeaders(
                Response.json({ error: "Forbidden" }, { status: 403 }),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                    isAuthResponse: true,
                }
            );
        }

        let staticDirReal: string | null = null;
        try {
            staticDirReal = await realpath(staticDir);
        } catch {
            staticDirReal = null;
        }

        if (!staticDirReal) {
            return applySecurityHeaders(
                new Response(buildNotBuiltHtml(), {
                    status: 200,
                    headers: {
                        "Content-Type": "text/html; charset=utf-8",
                        "Cache-Control": "no-store",
                    },
                }),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                }
            );
        }

        // Serve direct static asset if found
        const resolvedAsset = await resolveSafeStaticFile(staticDirReal, pathname);
        if (resolvedAsset) {
            const file = Bun.file(resolvedAsset.filePath);
            return applySecurityHeaders(
                new Response(req.method === "HEAD" ? null : file, {
                    status: 200,
                    headers: {
                        "Content-Type": getMimeType(resolvedAsset.filePath),
                        "Cache-Control": resolvedAsset.isHashedAsset
                            ? "public, max-age=31536000, immutable"
                            : "no-cache",
                    },
                }),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                }
            );
        }

        // If the request looks like a missing static asset (has file extension other than .html), return 404
        const ext = path.extname(pathname);
        if (ext && ext.toLowerCase() !== ".html") {
            return applySecurityHeaders(
                Response.json({ error: "Asset Not Found" }, { status: 404 }),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                }
            );
        }

        // SPA fallback to index.html
        const indexPath = path.join(staticDirReal, "index.html");
        const indexFile = Bun.file(indexPath);
        if (await indexFile.exists()) {
            return applySecurityHeaders(
                new Response(req.method === "HEAD" ? null : indexFile, {
                    status: 200,
                    headers: {
                        "Content-Type": "text/html; charset=utf-8",
                        "Cache-Control": "no-cache",
                    },
                }),
                {
                    origin,
                    allowedOrigins,
                    isAdminServer: true,
                }
            );
        }

        return applySecurityHeaders(
            new Response(buildNotBuiltHtml(), {
                status: 200,
                headers: {
                    "Content-Type": "text/html; charset=utf-8",
                    "Cache-Control": "no-store",
                },
            }),
            {
                origin,
                allowedOrigins,
                isAdminServer: true,
            }
        );
    };
}

export interface StartAdminServerOptions {
    hostname?: string;
    port?: number;
    staticDir?: string;
    allowedOrigins?: string[];
}

export function startAdminServer(options: StartAdminServerOptions = {}) {
    const hostname = options.hostname ?? DEFAULT_ADMIN_HOST;
    const port = options.port ?? DEFAULT_ADMIN_PORT;
    const allowedOrigins =
        options.allowedOrigins ?? getDefaultAdminAllowedOrigins(hostname, port);

    const handleAdminRequest = createAdminRequestHandler({
        staticDir: options.staticDir ?? DEFAULT_ADMIN_DIST_DIR,
        allowedOrigins,
        logger: {
            debug: (msg) => log.debug(`[Admin] ${msg}`),
            error: (msg) => log.error(`[Admin] ${msg}`),
            info: (msg, meta) =>
                meta ? log.withMetadata(meta).info(`[Admin] ${msg}`) : log.info(`[Admin] ${msg}`),
        },
    });

    const server = serve({
        hostname,
        port,
        fetch(req) {
            return handleAdminRequest(req);
        },
    });

    log.info(`Admin Module Manager server is running on http://${server.hostname}:${server.port}`);
    return server;
}
