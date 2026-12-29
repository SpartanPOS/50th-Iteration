import { getAuthStore } from "./store.ts";

const REVOKED_KEY_PREFIX = "auth:revoked:";

export async function revokeToken(jti: string, expSeconds: number): Promise<void> {
    if (!jti) return;
    const now = Math.floor(Date.now() / 1000);
    const ttlSeconds = Math.max(1, expSeconds - now);
    await getAuthStore().set(`${REVOKED_KEY_PREFIX}${jti}`, "1", ttlSeconds);
}

export async function isTokenRevoked(jti: string): Promise<boolean> {
    if (!jti) return true;
    const value = await getAuthStore().get(`${REVOKED_KEY_PREFIX}${jti}`);
    return value !== null;
}
