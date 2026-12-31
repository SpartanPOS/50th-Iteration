import { randomUUID } from "crypto";
import type { Message } from "kafkajs";
import { getProducer } from "./kafka.ts";
import { redactSensitiveData, type AuthContext } from "../auth/middleware.ts";
import { extractClientIp } from "../auth/rate-limit.ts";

export const AUDIT_TOPIC = process.env.KAFKA_AUDIT_TOPIC || "audit";
const MAX_PAYLOAD_BYTES = 16_384;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type AuditOperation = "read" | "write";
export type AuditOutcomeStatus = "success" | "denied" | "error";
export type AuditSource = "http" | "feature" | "controller";

export interface AuditActor {
    authenticated: boolean;
    userId: string | null;
    username: string | null;
    email: string | null;
    roles: string[];
    ip: string | null;
    userAgent: string | null;
}

export interface AuditAction {
    /** Canonical action key, e.g. "POST /items/:id" or "feature.dispatch.action" */
    name: string;
    operation: AuditOperation;
    method?: string;
    route?: string;
    path?: string;
    controller?: string | null;
    handler?: string | null;
    requiredPermissions?: string[];
    params?: Record<string, string>;
    query?: Record<string, string>;
    feature?: {
        ref: string;
        kind: string;
        featureId: string;
        featureSlug: string;
        instanceId: string | null;
        exportName: string;
    };
}

export interface AuditOutcome {
    status: AuditOutcomeStatus;
    statusCode?: number;
    durationMs?: number;
    error?: string;
}

export interface AuditEvent {
    schemaVersion: 1;
    eventId: string;
    timestamp: string;
    source: AuditSource;
    actor: AuditActor;
    action: AuditAction;
    /** Present on write actions: redacted payload written to the API or feature */
    payload?: unknown;
    outcome: AuditOutcome;
    metadata?: Record<string, unknown>;
}

export interface KafkaAuditRecord {
    topic: string;
    message: Message;
    event: AuditEvent;
}

export type AuditPublisher = (record: KafkaAuditRecord) => Promise<void>;

const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";
const recordedTestEvents: KafkaAuditRecord[] = [];
let customPublisher: AuditPublisher | null = null;

export function isWriteHttpMethod(method: string): boolean {
    return WRITE_METHODS.has(method.toUpperCase());
}

export function buildAuditActor(auth: AuthContext | null | undefined, req?: Request): AuditActor {
    const ip = req ? extractClientIp(req) : null;
    const userAgent = req ? req.headers.get("User-Agent") : null;

    if (!auth) {
        return {
            authenticated: false,
            userId: null,
            username: null,
            email: null,
            roles: [],
            ip,
            userAgent,
        };
    }

    return {
        authenticated: true,
        userId: auth.user.id,
        username: auth.user.username,
        email: auth.user.email || null,
        roles: [...auth.user.roles],
        ip,
        userAgent,
    };
}

function sanitizeAndBoundPayload(rawPayload: unknown): unknown {
    if (rawPayload === undefined) {
        return undefined;
    }

    const redacted = redactSensitiveData(rawPayload);
    try {
        const serialized = JSON.stringify(redacted);
        if (serialized.length > MAX_PAYLOAD_BYTES) {
            return {
                _truncated: true,
                originalBytes: serialized.length,
                preview: serialized.slice(0, 1024),
            };
        }
    } catch {
        return "[UNSERIALIZABLE_PAYLOAD]";
    }

    return redacted;
}

/**
 * Safely clones and reads the request body on write HTTP methods without consuming the original Request stream.
 */
export async function captureWriteRequestPayload(req: Request): Promise<unknown> {
    if (!isWriteHttpMethod(req.method)) {
        return undefined;
    }

    try {
        const cloned = req.clone();
        const contentType = cloned.headers.get("content-type")?.toLowerCase() ?? "";
        const text = await cloned.text();
        if (!text || text.trim().length === 0) {
            return null;
        }

        if (contentType.includes("application/json")) {
            try {
                return sanitizeAndBoundPayload(JSON.parse(text));
            } catch {
                return sanitizeAndBoundPayload(text);
            }
        }

        // Attempt JSON parse even if Content-Type header was omitted (common in tests/scripts)
        try {
            return sanitizeAndBoundPayload(JSON.parse(text));
        } catch {
            return sanitizeAndBoundPayload(text);
        }
    } catch {
        return undefined;
    }
}

export interface CreateAuditEventInput {
    source: AuditSource;
    auth?: AuthContext | null;
    req?: Request;
    action: AuditAction;
    payload?: unknown;
    outcome: AuditOutcome;
    metadata?: Record<string, unknown>;
}

export function createAuditEvent(input: CreateAuditEventInput): AuditEvent {
    const isWrite = input.action.operation === "write";

    const event: AuditEvent = {
        schemaVersion: 1,
        eventId: randomUUID(),
        timestamp: new Date().toISOString(),
        source: input.source,
        actor: buildAuditActor(input.auth, input.req),
        action: input.action,
        ...(isWrite && input.payload !== undefined
            ? { payload: sanitizeAndBoundPayload(input.payload) }
            : {}),
        outcome: input.outcome,
        ...(input.metadata ? { metadata: sanitizeAndBoundPayload(input.metadata) as Record<string, unknown> } : {}),
    };

    return event;
}

export function toKafkaAuditRecord(event: AuditEvent, topic: string = AUDIT_TOPIC): KafkaAuditRecord {
    const actorKey = event.actor.userId ?? event.actor.username ?? "anonymous";
    const message: Message = {
        key: `${event.source}.${event.action.operation}.${actorKey}`,
        value: JSON.stringify(event),
        headers: {
            "x-audit-schema": String(event.schemaVersion),
            "x-audit-source": event.source,
            "x-audit-operation": event.action.operation,
            "x-audit-action": event.action.name,
            "x-audit-actor": actorKey,
            "x-audit-status": event.outcome.status,
        },
    };

    return { topic, message, event };
}

/**
 * Publishes a standardized audit event to the Kafka `audit` topic.
 * Never throws to avoid interrupting API requests if Kafka is momentarily unreachable.
 */
export async function publishAuditEvent(
    input: CreateAuditEventInput,
    topic: string = AUDIT_TOPIC
): Promise<AuditEvent> {
    const event = createAuditEvent(input);
    const record = toKafkaAuditRecord(event, topic);

    try {
        if (customPublisher) {
            await customPublisher(record);
            return event;
        }

        if (isTestEnv) {
            recordedTestEvents.push(record);
            return event;
        }

        const producer = await getProducer();
        await producer.send({
            topic: record.topic,
            messages: [record.message],
        });
    } catch (err) {
        console.error(`[Audit:${record.topic}] Failed to publish audit event:`, err);
    }

    return event;
}

export function setAuditPublisher(publisher: AuditPublisher | null): void {
    customPublisher = publisher;
}

export function getRecordedAuditEvents(): KafkaAuditRecord[] {
    return [...recordedTestEvents];
}

export function clearRecordedAuditEvents(): void {
    recordedTestEvents.length = 0;
}
