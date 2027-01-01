import { verifyJWT, type JWTPayload } from "./jwt.ts";
import { isTokenRevoked } from "./revocation.ts";
import { evaluatePermissions, type EffectivePermissions } from "./permissions.ts";
import { User, type PublicUser } from "../model/users.model.ts";

export interface RouteAuthConfig {
    /** Explicitly allow unauthenticated access. All other routes are protected by default. */
    public?: boolean;
    /** Require a valid authenticated user (even if no specific permission is listed). */
    authenticated?: boolean;
    /** Required namespace permissions (e.g. ["items:write"]). */
    permissions?: string[];
    /** Whether all permissions ("all") or any one permission ("any") must be satisfied. Defaults to "all". */
    mode?: "all" | "any";
}

export type RouteAuthInput = string | string[] | RouteAuthConfig;

export interface AuthContext {
    user: PublicUser;
    userRecord: User;
    token: string;
    tokenPayload: JWTPayload;
    effectivePermissions: EffectivePermissions;
}

const requestAuthMap = new WeakMap<Request, AuthContext>();

export function setRequestAuth(req: Request, auth: AuthContext): void {
    requestAuthMap.set(req, auth);
}

export function getRequestAuth(req: Request): AuthContext | null {
    return requestAuthMap.get(req) ?? null;
}

export function normalizeRouteAuth(input?: RouteAuthInput): RouteAuthConfig {
    if (input === undefined) {
        // Secure by default: require authentication unless explicitly marked { public: true }
        return { authenticated: true, permissions: [], mode: "all" };
    }
    if (typeof input === "string") {
        return { authenticated: true, permissions: [input], mode: "all" };
    }
    if (Array.isArray(input)) {
        return { authenticated: true, permissions: [...input], mode: "all" };
    }
    if (input.public) {
        return { public: true, authenticated: false, permissions: [], mode: "all" };
    }
    return {
        public: false,
        authenticated: true,
        permissions: input.permissions ? [...input.permissions] : [],
        mode: input.mode ?? "all",
    };
}

export function extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
    return match?.[1] ?? null;
}

export type AuthenticateResult =
    | { ok: true; auth: AuthContext }
    | { ok: false; status: 401; error: string };

export async function authenticateToken(token: string): Promise<AuthenticateResult> {
    if (!token) {
        return { ok: false, status: 401, error: "Unauthorized: Missing bearer token" };
    }

    const payload = await verifyJWT(token);
    if (!payload) {
        return { ok: false, status: 401, error: "Unauthorized: Invalid or expired token" };
    }

    if (await isTokenRevoked(payload.jti)) {
        return { ok: false, status: 401, error: "Unauthorized: Token has been revoked" };
    }

    const user = await User.getById(payload.sub);
    if (!user || !user.isActive) {
        return { ok: false, status: 401, error: "Unauthorized: Account unavailable or inactive" };
    }

    if (user.tokenVersion !== payload.ver) {
        return { ok: false, status: 401, error: "Unauthorized: Session has been invalidated" };
    }

    const effectivePermissions = await user.getEffectivePermissions();
    const auth: AuthContext = {
        user: user.toPublicJSON(),
        userRecord: user,
        token,
        tokenPayload: payload,
        effectivePermissions,
    };

    return { ok: true, auth };
}

export async function authenticateRequest(req: Request): Promise<AuthenticateResult> {
    const token = extractBearerToken(req);
    if (!token) {
        return { ok: false, status: 401, error: "Unauthorized: Missing or invalid Authorization header" };
    }
    return authenticateToken(token);
}

export type AuthorizeResult =
    | { ok: true; auth: AuthContext | null }
    | { ok: false; response: Response; auth?: AuthContext | null };

export async function authorizeRequest(
    req: Request,
    authConfig: RouteAuthConfig
): Promise<AuthorizeResult> {
    if (authConfig.public) {
        return { ok: true, auth: null };
    }

    const authResult = await authenticateRequest(req);
    if (!authResult.ok) {
        return {
            ok: false,
            auth: null,
            response: Response.json(
                { error: authResult.error },
                { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="pos-api"' } }
            ),
        };
    }

    const requiredPermissions = authConfig.permissions ?? [];
    if (requiredPermissions.length > 0) {
        const mode = authConfig.mode ?? "all";
        const permitted = evaluatePermissions(
            authResult.auth.effectivePermissions,
            requiredPermissions,
            mode
        );

        if (!permitted) {
            return {
                ok: false,
                auth: authResult.auth,
                response: Response.json(
                    { error: "Forbidden: Insufficient permissions" },
                    { status: 403 }
                ),
            };
        }
    }

    setRequestAuth(req, authResult.auth);
    return { ok: true, auth: authResult.auth };
}

/**
 * Authenticates WebSocket upgrade requests.
 * Supports `Authorization: Bearer <token>` header or `?token=<jwt>` query param (for browser WebSocket clients).
 * Enforces the `ws:connect` permission.
 */
export async function authorizeWebSocket(req: Request): Promise<AuthorizeResult> {
    let token = extractBearerToken(req);
    if (!token) {
        try {
            const url = new URL(req.url);
            token = url.searchParams.get("token");
        } catch {
            token = null;
        }
    }

    if (!token) {
        return {
            ok: false,
            response: Response.json(
                { error: "Unauthorized: WebSocket authentication required" },
                { status: 401 }
            ),
        };
    }

    const authResult = await authenticateToken(token);
    if (!authResult.ok) {
        return {
            ok: false,
            response: Response.json({ error: authResult.error }, { status: 401 }),
        };
    }

    const canConnect = evaluatePermissions(authResult.auth.effectivePermissions, ["ws:connect"], "all");
    if (!canConnect) {
        return {
            ok: false,
            response: Response.json(
                { error: "Forbidden: Missing 'ws:connect' permission" },
                { status: 403 }
            ),
        };
    }

    setRequestAuth(req, authResult.auth);
    return { ok: true, auth: authResult.auth };
}

const SENSITIVE_KEYS = new Set([
    "password",
    "passwordhash",
    "currentpassword",
    "newpassword",
    "token",
    "refreshtoken",
    "authorization",
    "secret",
    "jwt_secret",
    "card_number",
]);

export function redactSensitiveData(input: unknown): unknown {
    if (input === null || input === undefined) return input;
    if (Array.isArray(input)) {
        return input.map(redactSensitiveData);
    }
    if (typeof input === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
            if (SENSITIVE_KEYS.has(key.toLowerCase())) {
                result[key] = "[REDACTED]";
            } else {
                result[key] = redactSensitiveData(value);
            }
        }
        return result;
    }
    return input;
}

const DEFAULT_ALLOWED_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS || "http://localhost:5173,http://localhost:3000")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

export const ADMIN_CONTENT_SECURITY_POLICY =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

export interface SecurityHeadersOptions {
    isAuthResponse?: boolean;
    origin?: string | null;
    allowedOrigins?: string[];
    isAdminServer?: boolean;
    contentSecurityPolicy?: string;
}

export function applySecurityHeaders(
    res: Response,
    options?: SecurityHeadersOptions
): Response {
    const headers = new Headers(res.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Permissions-Policy", "geolocation=(), microphone=(), camera=()");

    if (options?.isAdminServer) {
        headers.set("Cross-Origin-Opener-Policy", "same-origin");
        headers.set("Cross-Origin-Resource-Policy", "same-origin");
        headers.set(
            "Content-Security-Policy",
            options.contentSecurityPolicy ?? ADMIN_CONTENT_SECURITY_POLICY
        );
    } else if (options?.contentSecurityPolicy) {
        headers.set("Content-Security-Policy", options.contentSecurityPolicy);
    }

    if (options?.isAuthResponse) {
        headers.set("Cache-Control", "no-store");
        headers.set("Pragma", "no-cache");
    }

    const origin = options?.origin;
    const allowList = options?.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
    if (origin && allowList.includes(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Vary", "Origin");
        headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
        headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    }

    return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
    });
}
