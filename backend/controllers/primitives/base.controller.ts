import { getProducer } from '../../events/kafka.ts';
import type { Message } from 'kafkajs';

interface options {
    topic: string;
}

const isTestEnv = process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";

export class BaseController {
    kafka: (msg: Message[]) => Promise<void>;

    constructor(options: options) {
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
}
