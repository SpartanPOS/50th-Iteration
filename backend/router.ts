import "reflect-metadata";
import { extractPathParams, type RouteDefinition, type RouteHandler } from "./decorator.ts";
import {
    applySecurityHeaders,
    authorizeRequest,
    type RouteAuthConfig,
} from "./auth/middleware.ts";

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
            });

            logger?.debug(
                `Registered route: ${lookupKey} (${route.auth.public ? "public" : route.auth.permissions?.join(",") || "authenticated"})`
            );
        });
    });

    return routesMap;
}

export function createRequestHandler(
    controllers: Array<new (...args: any[]) => unknown>,
    logger?: RouterLogger
): (req: Request) => Promise<Response> {
    const routesMap = buildRoutesMap(controllers, logger);

    return async (req: Request): Promise<Response> => {
        const startTime = performance.now();
        const origin = req.headers.get("Origin");
        const url = new URL(req.url);
        const pathname = url.pathname === "/" ? "/" : url.pathname.replace(/\/$/, "");
        const isAuthResponse = pathname.startsWith("/users/auth") || pathname.startsWith("/rbac");

        // Handle CORS preflight
        if (req.method === "OPTIONS") {
            return applySecurityHeaders(new Response(null, { status: 204 }), { origin });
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

        let response: Response | undefined;
        try {
            if (!routeConfig) {
                response = Response.json({ error: "Not Found" }, { status: 404 });
            } else {
                const authz = await authorizeRequest(req, routeConfig.auth);
                if (!authz.ok) {
                    response = authz.response;
                } else {
                    response = await routeConfig.handler(req, routeParams);
                }
            }
        } catch (err) {
            logger?.error("Error handling request: " + err);
            response = Response.json({ error: "Internal Server Error" }, { status: 500 });
        } finally {
            const duration = performance.now() - startTime;
            logger?.info("HTTP request processed", {
                method: req.method,
                path: url.pathname,
                statusCode: response?.status ?? 500,
                durationMs: parseFloat(duration.toFixed(3)),
            });
        }

        return applySecurityHeaders(response, { isAuthResponse, origin });
    };
}
