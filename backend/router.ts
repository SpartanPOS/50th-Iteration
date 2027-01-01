import "reflect-metadata";
import { extractPathParams, type RouteDefinition, type RouteHandler } from "./decorator.ts";
import {
    applySecurityHeaders,
    authorizeRequest,
    getRequestAuth,
    type AuthContext,
    type RouteAuthConfig,
} from "./auth/middleware.ts";
import {
    captureWriteRequestPayload,
    isWriteHttpMethod,
    publishAuditEvent,
    type AuditOutcomeStatus,
} from "./events/audit.ts";

function pathPatternToRegExp(path: string): RegExp {
    const pattern = path
        .split("/")
        .map((segment) => {
            if (segment.startsWith(":")) return "([^/]+)";
            return segment.replace(/[-\\^$*+?.()|[\]{}]/g, "\\$&");
        })
        .join("/");
    return new RegExp(`^${pattern}$`);
}

export interface CompiledRoute {
    handler: RouteHandler;
    auth: RouteAuthConfig;
    pattern: RegExp;
    routePath: string;
    controllerName: string;
    handlerName: string;
}

export interface RouterLogger {
    debug(msg: string): void;
    error(msg: string): void;
    info(msg: string, meta?: Record<string, unknown>): void;
}

export function buildRoutesMap(
    controllers: Array<new (...args: any[]) => unknown>,
    logger?: RouterLogger
): Map<string, CompiledRoute> {
    const routesMap = new Map<string, CompiledRoute>();

    controllers.forEach((ControllerClass) => {
        const instance = new ControllerClass();
        const basePath = Reflect.getMetadata("basePath", ControllerClass) as string | undefined;
        const routes = Reflect.getMetadata("routes", ControllerClass) as RouteDefinition[] | undefined;

        if (!routes || !basePath) return;

        routes.forEach((route) => {
            const fullPath = `${basePath}${route.path}`.replace(/\/+/g, "/").replace(/\/$/, "") || "/";
            const lookupKey = `${route.method}:${fullPath}`;
            const pattern = pathPatternToRegExp(fullPath);

            const handler = (instance as Record<string, RouteHandler | undefined>)[route.methodName];
            if (!handler) {
                throw new Error(`Handler "${route.methodName}" not found on ${ControllerClass.name}`);
            }

            routesMap.set(lookupKey, {
                handler: handler.bind(instance),
                auth: route.auth,
                pattern,
                routePath: fullPath,
                controllerName: ControllerClass.name,
                handlerName: route.methodName,
            });

            logger?.debug(
                `Registered route: ${lookupKey} (${route.auth.public ? "public" : route.auth.permissions?.join(",") || "authenticated"})`
            );
        });
    });

    return routesMap;
}

function extractQueryObject(url: URL): Record<string, string> | undefined {
    const entries = Array.from(url.searchParams.entries());
    if (entries.length === 0) return undefined;
    const query: Record<string, string> = {};
    for (const [k, v] of entries) {
        query[k] = v;
    }
    return query;
}

function deriveAuditStatus(statusCode: number): AuditOutcomeStatus {
    if (statusCode === 401 || statusCode === 403) return "denied";
    if (statusCode >= 400) return "error";
    return "success";
}

export interface RequestHandlerOptions {
    /** Optional prefix stripped from incoming URL pathnames before route matching (e.g. "/api") */
    apiPrefix?: string;
    /** Explicit CORS origin allowlist for this handler */
    allowedOrigins?: string[];
    /** Enables hardened admin headers (CSP, COOP, CORP, no-store on API responses) */
    isAdminServer?: boolean;
}

export function createRequestHandler(
    controllers: Array<new (...args: any[]) => unknown>,
    logger?: RouterLogger,
    options?: RequestHandlerOptions
): (req: Request) => Promise<Response> {
    const routesMap = buildRoutesMap(controllers, logger);
    const normalizedPrefix = options?.apiPrefix
        ? `/${options.apiPrefix.replace(/^\/+|\/+$/g, "")}`
        : null;

    return async (req: Request): Promise<Response> => {
        const startTime = performance.now();
        const origin = req.headers.get("Origin");
        const url = new URL(req.url);
        let pathname = url.pathname === "/" ? "/" : url.pathname.replace(/\/$/, "");

        if (normalizedPrefix) {
            if (pathname === normalizedPrefix) {
                pathname = "/";
            } else if (pathname.startsWith(`${normalizedPrefix}/`)) {
                pathname = pathname.slice(normalizedPrefix.length) || "/";
            } else {
                return applySecurityHeaders(
                    Response.json({ error: "Not Found" }, { status: 404 }),
                    {
                        origin,
                        allowedOrigins: options?.allowedOrigins,
                        isAdminServer: options?.isAdminServer,
                        isAuthResponse: options?.isAdminServer,
                    }
                );
            }
        }

        const isAuthResponse =
            Boolean(options?.isAdminServer) ||
            pathname.startsWith("/users/auth") ||
            pathname.startsWith("/rbac");

        // Handle CORS preflight
        if (req.method === "OPTIONS") {
            return applySecurityHeaders(new Response(null, { status: 204 }), {
                origin,
                allowedOrigins: options?.allowedOrigins,
                isAdminServer: options?.isAdminServer,
            });
        }

        const lookupKey = `${req.method}:${pathname}`;
        let routeConfig = routesMap.get(lookupKey);
        let routeParams: Record<string, string> | undefined;

        if (!routeConfig) {
            for (const [key, config] of routesMap.entries()) {
                if (!key.startsWith(`${req.method}:`)) continue;
                if (config.pattern.test(pathname)) {
                    routeConfig = config;
                    routeParams = extractPathParams(config.routePath, pathname) ?? undefined;
                    break;
                }
            }
        } else {
            routeParams = extractPathParams(routeConfig.routePath, pathname) ?? undefined;
        }

        const isWrite = isWriteHttpMethod(req.method);
        const writePayload = isWrite ? await captureWriteRequestPayload(req) : undefined;
        let resolvedAuth: AuthContext | null = null;
        let auditError: string | undefined;
        let response: Response | undefined;

        try {
            if (!routeConfig) {
                response = Response.json({ error: "Not Found" }, { status: 404 });
            } else {
                const authz = await authorizeRequest(req, routeConfig.auth);
                resolvedAuth = authz.auth ?? null;
                if (!authz.ok) {
                    response = authz.response;
                } else {
                    response = await routeConfig.handler(req, routeParams);
                }
            }
        } catch (err) {
            auditError = err instanceof Error ? err.message : String(err);
            logger?.error("Error handling request: " + err);
            response = Response.json({ error: "Internal Server Error" }, { status: 500 });
        } finally {
            const durationMs = parseFloat((performance.now() - startTime).toFixed(3));
            const statusCode = response?.status ?? 500;
            const effectiveAuth = resolvedAuth ?? getRequestAuth(req);
            const routePath = routeConfig?.routePath ?? pathname;
            const query = extractQueryObject(url);

            await publishAuditEvent({
                source: "http",
                auth: effectiveAuth,
                req,
                action: {
                    name: `${req.method.toUpperCase()} ${routePath}`,
                    operation: isWrite ? "write" : "read",
                    method: req.method.toUpperCase(),
                    route: routePath,
                    path: pathname,
                    controller: routeConfig?.controllerName ?? null,
                    handler: routeConfig?.handlerName ?? null,
                    requiredPermissions: routeConfig?.auth.permissions ?? [],
                    ...(routeParams && Object.keys(routeParams).length > 0 ? { params: routeParams } : {}),
                    ...(query ? { query } : {}),
                },
                ...(isWrite ? { payload: writePayload } : {}),
                outcome: {
                    status: deriveAuditStatus(statusCode),
                    statusCode,
                    durationMs,
                    ...(auditError ? { error: auditError } : {}),
                },
            });

            logger?.info("HTTP request processed", {
                method: req.method,
                path: url.pathname,
                statusCode,
                durationMs,
            });
        }

        return applySecurityHeaders(response, {
            isAuthResponse,
            origin,
            allowedOrigins: options?.allowedOrigins,
            isAdminServer: options?.isAdminServer,
        });
    };
}
