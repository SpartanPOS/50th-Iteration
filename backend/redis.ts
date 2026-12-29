import { createClient } from 'redis';
import { LogLayer } from "loglayer";
import { getSimplePrettyTerminal } from "@loglayer/transport-simple-pretty-terminal";

const log = new LogLayer({
    prefix: "[Redis Client]",
    transport: getSimplePrettyTerminal({
        runtime: "node",
        viewMode: "inline"
    })
});

const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";

let redis: any;

if (isTestEnv) {
    log.info('Skipping Redis connection in test environment...');
    const { default: RedisMock } = await import("ioredis-mock");
    redis = new RedisMock();
} else {
    log.info('Initializing Redis client...');
    redis = createClient({
        url: process.env.REDIS_URL,
    });
    // Redis OM 0.4.7 only recognizes older RediSearch messages for a missing index.
    if (redis.ft?.dropIndex) {
        const dropIndex = redis.ft.dropIndex.bind(redis.ft);
        redis.ft.dropIndex = async (...args: Parameters<typeof redis.ft.dropIndex>) => {
            try {
                return await dropIndex(...args);
            } catch (error) {
                if (error instanceof Error && /^SEARCH_INDEX_NOT_FOUND(?:\s|$)/.test(error.message)) {
                    return;
                }
                throw error;
            }
        };
    }
    redis.on('error', (err: Error) => log.error('Redis Client Error', err.message));
    await redis.connect();
}

export default redis;
