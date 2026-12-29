import redis from "../redis.ts";

export interface AuthKVStore {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds?: number): Promise<void>;
    del(key: string): Promise<void>;
    sAdd(key: string, member: string): Promise<void>;
    sRem(key: string, member: string): Promise<void>;
    sMembers(key: string): Promise<string[]>;
    incrWithTtl(key: string, ttlSeconds: number): Promise<{ count: number; ttlSeconds: number }>;
    clearTestStore?(): void;
}

interface MemoryEntry {
    value: string;
    expiresAt: number | null;
}

class InMemoryKVStore implements AuthKVStore {
    private values = new Map<string, MemoryEntry>();
    private sets = new Map<string, Set<string>>();

    private isExpired(entry: MemoryEntry | undefined): boolean {
        if (!entry) return true;
        if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
            return true;
        }
        return false;
    }

    async get(key: string): Promise<string | null> {
        const entry = this.values.get(key);
        if (this.isExpired(entry)) {
            this.values.delete(key);
            return null;
        }
        return entry!.value;
    }

    async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
        const expiresAt = ttlSeconds && ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : null;
        this.values.set(key, { value, expiresAt });
    }

    async del(key: string): Promise<void> {
        this.values.delete(key);
        this.sets.delete(key);
    }

    async sAdd(key: string, member: string): Promise<void> {
        let set = this.sets.get(key);
        if (!set) {
            set = new Set<string>();
            this.sets.set(key, set);
        }
        set.add(member);
    }

    async sRem(key: string, member: string): Promise<void> {
        const set = this.sets.get(key);
        if (set) {
            set.delete(member);
        }
    }

    async sMembers(key: string): Promise<string[]> {
        const set = this.sets.get(key);
        return set ? Array.from(set) : [];
    }

    async incrWithTtl(key: string, ttlSeconds: number): Promise<{ count: number; ttlSeconds: number }> {
        const existing = this.values.get(key);
        if (this.isExpired(existing)) {
            const expiresAt = Date.now() + ttlSeconds * 1000;
            this.values.set(key, { value: "1", expiresAt });
            return { count: 1, ttlSeconds };
        }
        const nextCount = parseInt(existing!.value, 10) + 1;
        this.values.set(key, { value: String(nextCount), expiresAt: existing!.expiresAt });
        const remainingSeconds = existing!.expiresAt
            ? Math.max(1, Math.ceil((existing!.expiresAt - Date.now()) / 1000))
            : ttlSeconds;
        return { count: nextCount, ttlSeconds: remainingSeconds };
    }

    clearTestStore(): void {
        this.values.clear();
        this.sets.clear();
    }
}

class RedisKVStore implements AuthKVStore {
    async get(key: string): Promise<string | null> {
        const result = await redis.get(key);
        return result ?? null;
    }

    async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
        if (ttlSeconds && ttlSeconds > 0) {
            if (typeof redis.setEx === "function") {
                await redis.setEx(key, Math.ceil(ttlSeconds), value);
            } else {
                await redis.set(key, value, { EX: Math.ceil(ttlSeconds) });
            }
        } else {
            await redis.set(key, value);
        }
    }

    async del(key: string): Promise<void> {
        await redis.del(key);
    }

    async sAdd(key: string, member: string): Promise<void> {
        if (typeof redis.sAdd === "function") {
            await redis.sAdd(key, member);
        } else {
            await redis.sadd(key, member);
        }
    }

    async sRem(key: string, member: string): Promise<void> {
        if (typeof redis.sRem === "function") {
            await redis.sRem(key, member);
        } else {
            await redis.srem(key, member);
        }
    }

    async sMembers(key: string): Promise<string[]> {
        if (typeof redis.sMembers === "function") {
            return await redis.sMembers(key);
        }
        return await redis.smembers(key);
    }

    async incrWithTtl(key: string, ttlSeconds: number): Promise<{ count: number; ttlSeconds: number }> {
        const count = await redis.incr(key);
        if (count === 1) {
            await redis.expire(key, Math.ceil(ttlSeconds));
            return { count, ttlSeconds: Math.ceil(ttlSeconds) };
        }
        const remaining = await redis.ttl(key);
        return {
            count,
            ttlSeconds: remaining > 0 ? remaining : Math.ceil(ttlSeconds),
        };
    }
}

const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";

export const memoryAuthStore = new InMemoryKVStore();
let activeStore: AuthKVStore = isTestEnv ? memoryAuthStore : new RedisKVStore();

export function getAuthStore(): AuthKVStore {
    return activeStore;
}

export function setAuthStore(store: AuthKVStore): void {
    activeStore = store;
}

export function resetTestAuthStore(): void {
    memoryAuthStore.clearTestStore();
}
