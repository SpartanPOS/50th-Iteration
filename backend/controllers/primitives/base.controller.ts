import { getProducer } from '../../events/kafka.ts';
import type { Message } from 'kafkajs';
import { getRequestAuth } from '../../auth/middleware.ts';
import {
    publishAuditEvent,
    type AuditOperation,
    type AuditOutcome,
} from '../../events/audit.ts';

interface options {
    topic: string;
}

const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";

export interface ControllerAuditInput {
    action: string;
    operation: AuditOperation;
    payload?: unknown;
    outcome?: AuditOutcome;
    metadata?: Record<string, unknown>;
}

export class BaseController {
    kafka: (msg: Message[]) => Promise<void>;
    protected topic: string;

    constructor(options: options) {
        this.topic = options.topic;
        this.kafka = async (msg: Message[]) => {
            if (isTestEnv) {
                return;
            }
            try {
                const producer = await getProducer();
                await producer.send({
                    topic: options.topic,
                    messages: msg,
                });
            } catch (err) {
                console.error(`[Kafka:${options.topic}] Failed to publish message:`, err);
            }
        };
    }

    /**
     * Emits a standardized audit record using the authenticated user context attached to `req`.
     */
    protected async audit(req: Request | undefined, details: ControllerAuditInput): Promise<void> {
        const auth = req ? getRequestAuth(req) : null;
        await publishAuditEvent({
            source: "controller",
            auth,
            req,
            action: {
                name: details.action,
                operation: details.operation,
                controller: this.constructor.name,
            },
            ...(details.operation === "write" && details.payload !== undefined
                ? { payload: details.payload }
                : {}),
            outcome: details.outcome ?? { status: "success" },
            metadata: {
                topic: this.topic,
                ...(details.metadata ?? {}),
            },
        });
    }
}
