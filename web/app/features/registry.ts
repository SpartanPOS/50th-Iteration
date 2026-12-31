import type { ClientFeatureHandler } from "./contracts";

export class ClientFeatureRegistry {
    private handlers = new Map<string, ClientFeatureHandler>();

    register(handler: ClientFeatureHandler): void {
        this.handlers.set(handler.featureId.trim().toLowerCase(), handler);
    }

    get(featureId: string): ClientFeatureHandler | undefined {
        return this.handlers.get(featureId.trim().toLowerCase());
    }

    list(): ClientFeatureHandler[] {
        return Array.from(this.handlers.values());
    }
}

export const clientFeatureRegistry = new ClientFeatureRegistry();
