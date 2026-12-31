import { kafka } from "../events/kafka.ts";
import type { ServerWebSocket } from "bun";
import type { AuthContext } from "../auth/middleware.ts";
import { evaluatePermission } from "../auth/permissions.ts";

export interface WSClientData {
    auth: AuthContext;
}

const clients = new Set<ServerWebSocket<WSClientData>>();

// Topics that should never be broadcast over general WebSockets (security-sensitive audit/auth topics)
const RESTRICTED_BROADCAST_TOPICS = new Set(["users", "rbac", "audit"]);

const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";

async function processMessage(topic: string, partition: number, message: any) {
    return {
        key: message.key?.toString() ?? "",
        message: message.value?.toString() ?? "",
        topic,
        partition,
        timestamp: message.timestamp,
    };
}

async function handleKafkaMessage(topic: string, partition: number, message: any) {
    if (RESTRICTED_BROADCAST_TOPICS.has(topic)) {
        return;
    }

    const processedMessage = await processMessage(topic, partition, message);
    const serialized = JSON.stringify(processedMessage);
    clients.forEach((client) => {
        try {
            client.send(serialized);
        } catch {
            clients.delete(client);
        }
    });
}

let consumerStarted = false;

export async function startWebSocketConsumer(): Promise<void> {
    if (isTestEnv || consumerStarted) return;
    consumerStarted = true;

    const consumer = kafka.consumer({
        groupId: "ws-clients",
    });

    await consumer.connect();
    await consumer.subscribe({
        topic: /^(?!_).*$/,
        fromBeginning: false,
    });

    await consumer.run({
        eachMessage: async ({ topic, partition, message }) => {
            await handleKafkaMessage(topic, partition, message);
        },
    });
}

export function onNewClient(client: ServerWebSocket<WSClientData>): boolean {
    clients.add(client);
    return true;
}

export function onCloseClient(client: ServerWebSocket<WSClientData>): void {
    clients.delete(client);
}

export function onMessage(client: ServerWebSocket<WSClientData>, message: string | Buffer): void {
    const auth = client.data?.auth;
    if (!auth || !evaluatePermission(auth.effectivePermissions, "ws:broadcast")) {
        client.send(JSON.stringify({ error: "Forbidden: Missing 'ws:broadcast' permission" }));
        return;
    }

    const payload = JSON.stringify({
        from: auth.user.username,
        message: typeof message === "string" ? message : message.toString("utf8"),
    });

    clients.forEach((peer) => {
        try {
            peer.send(payload);
        } catch {
            clients.delete(peer);
        }
    });
}
