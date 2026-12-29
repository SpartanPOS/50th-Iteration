import { getAuthStore } from "./store.ts";

const RATE_LIMIT_PREFIX = "auth:ratelimit:login:";
const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_WINDOW_SECONDS = 15 * 60; // 15 minutes

export interface RateLimitStatus {
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
}

export function buildLoginRateLimitKey(ip: string, username: string): string {
    const cleanIp = (ip || "unknown").trim().toLowerCase().replace(/[^a-z0-9.:_-]/g, "_");
    const cleanUser = (username || "unknown").trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
    return `${RATE_LIMIT_PREFIX}${cleanIp}:${cleanUser}`;
}

export function extractClientIp(req: Request): string {
    const forwarded = req.headers.get("x-forwarded-for");
    if (forwarded) {
        const first = forwarded.split(",")[0]?.trim();
        if (first) return first;
    }
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
    return "local";
}

export async function checkLoginRateLimit(
    ip: string,
    username: string,
    maxAttempts: number = DEFAULT_MAX_ATTEMPTS
): Promise<RateLimitStatus> {
    const key = buildLoginRateLimitKey(ip, username);
    const existing = await getAuthStore().get(key);
    const count = existing ? parseInt(existing, 10) : 0;

    if (count >= maxAttempts) {
        return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: DEFAULT_WINDOW_SECONDS,
        };
    }

    return {
        allowed: true,
        remaining: Math.max(0, maxAttempts - count),
        retryAfterSeconds: 0,
    };
}

export async function recordFailedLoginAttempt(
    ip: string,
    username: string,
    maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
    windowSeconds: number = DEFAULT_WINDOW_SECONDS
): Promise<RateLimitStatus> {
    const key = buildLoginRateLimitKey(ip, username);
    const { count, ttlSeconds } = await getAuthStore().incrWithTtl(key, windowSeconds);
    return {
        allowed: count < maxAttempts,
        remaining: Math.max(0, maxAttempts - count),
        retryAfterSeconds: count >= maxAttempts ? ttlSeconds : 0,
    };
}

export async function resetLoginRateLimit(ip: string, username: string): Promise<void> {
    const key = buildLoginRateLimitKey(ip, username);
    await getAuthStore().del(key);
}
