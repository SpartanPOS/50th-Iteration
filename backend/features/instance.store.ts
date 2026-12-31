import { randomUUID } from "crypto";
import { getAuthStore } from "../auth/store.ts";
import {
    FeatureConfigError,
    FeatureError,
    FeatureNotFoundError,
    UUID_REGEX,
    formatFeatureRef,
    isFeatureRef,
    type FeatureInstanceRecord,
    type FeatureKind,
    type SideActionSlot,
} from "./contracts.ts";
import { featureRegistry, type FeatureRegistry } from "./registry.ts";

const INSTANCE_INDEX_KEY = "features:instances:index";
const INSTANCE_KEY_PREFIX = "features:instance:";
const ACTION_LAYOUT_KEY = "features:actions:layout";

export interface CreateFeatureInstanceInput {
    /** Optional explicit UUID (primarily for deterministic seeding/tests) */
    id?: string;
    featureId: string;
    name: string;
    config?: Record<string, unknown>;
    enabled?: boolean;
}

export interface UpdateFeatureInstanceInput {
    name?: string;
    config?: Record<string, unknown>;
    enabled?: boolean;
}

export class FeatureInstanceStore {
    private registry: FeatureRegistry;

    constructor(registry: FeatureRegistry = featureRegistry) {
        this.registry = registry;
    }

    async create(
        input: CreateFeatureInstanceInput,
        touchedBy: string | null = "system"
    ): Promise<FeatureInstanceRecord> {
        const feature = this.registry.get(input.featureId);
        if (!feature) {
            throw new FeatureNotFoundError(`Feature definition '${input.featureId}' not found`, {
                featureId: input.featureId,
            });
        }

        const name = input.name?.trim();
        if (!name || name.length > 100) {
            throw new FeatureError(
                "Instance name must be between 1 and 100 characters",
                400,
                "INVALID_INSTANCE_NAME"
            );
        }

        const rawConfig = input.config ?? feature.defaultConfig ?? {};
        const parsedConfig = feature.configSchema.safeParse(rawConfig);
        if (!parsedConfig.success) {
            throw new FeatureConfigError(
                `Invalid configuration for feature '${feature.slug}'`,
                { issues: parsedConfig.error.issues }
            );
        }

        const id = (input.id ?? randomUUID()).trim().toLowerCase();
        if (!UUID_REGEX.test(id)) {
            throw new FeatureError(`Invalid instance UUID '${id}'`, 400, "INVALID_UUID");
        }

        const store = getAuthStore();
        const existing = await store.get(`${INSTANCE_KEY_PREFIX}${id}`);
        if (existing) {
            throw new FeatureError(
                `Feature instance '${id}' already exists`,
                409,
                "INSTANCE_ALREADY_EXISTS"
            );
        }

        const now = new Date().toISOString();
        const record: FeatureInstanceRecord = {
            id,
            ref: formatFeatureRef(feature.kind, id),
            featureId: feature.id,
            featureSlug: feature.slug,
            kind: feature.kind,
            name,
            config: parsedConfig.data as Record<string, unknown>,
            enabled: input.enabled ?? true,
            createdAt: now,
            updatedAt: now,
            touchedBy,
        };

        await store.set(`${INSTANCE_KEY_PREFIX}${id}`, JSON.stringify(record));
        await store.sAdd(INSTANCE_INDEX_KEY, id);
        return record;
    }

    async getById(id: string): Promise<FeatureInstanceRecord | null> {
        const normalizedId = id.trim().toLowerCase();
        if (!UUID_REGEX.test(normalizedId)) {
            return null;
        }
        const raw = await getAuthStore().get(`${INSTANCE_KEY_PREFIX}${normalizedId}`);
        if (!raw) return null;
        try {
            return JSON.parse(raw) as FeatureInstanceRecord;
        } catch {
            return null;
        }
    }

    async list(kind?: FeatureKind): Promise<FeatureInstanceRecord[]> {
        const store = getAuthStore();
        const ids = await store.sMembers(INSTANCE_INDEX_KEY);
        const records: FeatureInstanceRecord[] = [];

        for (const id of ids) {
            const record = await this.getById(id);
            if (!record) continue;
            if (kind && record.kind !== kind) continue;
            records.push(record);
        }

        return records.sort((a, b) => a.name.localeCompare(b.name));
    }

    async update(
        id: string,
        patch: UpdateFeatureInstanceInput,
        touchedBy: string | null = "system"
    ): Promise<FeatureInstanceRecord> {
        const existing = await this.getById(id);
        if (!existing) {
            throw new FeatureNotFoundError(`Feature instance '${id}' not found`, { id });
        }

        const feature = this.registry.get(existing.featureId);
        if (!feature) {
            throw new FeatureNotFoundError(
                `Underlying feature '${existing.featureId}' is no longer registered`,
                { featureId: existing.featureId }
            );
        }

        let nextName = existing.name;
        if (patch.name !== undefined) {
            const trimmed = patch.name.trim();
            if (!trimmed || trimmed.length > 100) {
                throw new FeatureError(
                    "Instance name must be between 1 and 100 characters",
                    400,
                    "INVALID_INSTANCE_NAME"
                );
            }
            nextName = trimmed;
        }

        let nextConfig = existing.config;
        if (patch.config !== undefined) {
            const parsedConfig = feature.configSchema.safeParse(patch.config);
            if (!parsedConfig.success) {
                throw new FeatureConfigError(
                    `Invalid configuration for feature '${feature.slug}'`,
                    { issues: parsedConfig.error.issues }
                );
            }
            nextConfig = parsedConfig.data as Record<string, unknown>;
        }

        const updated: FeatureInstanceRecord = {
            ...existing,
            name: nextName,
            config: nextConfig,
            enabled: patch.enabled ?? existing.enabled,
            updatedAt: new Date().toISOString(),
            touchedBy,
        };

        await getAuthStore().set(`${INSTANCE_KEY_PREFIX}${updated.id}`, JSON.stringify(updated));
        return updated;
    }

    async delete(id: string): Promise<boolean> {
        const existing = await this.getById(id);
        if (!existing) {
            return false;
        }
        const store = getAuthStore();
        await store.del(`${INSTANCE_KEY_PREFIX}${existing.id}`);
        await store.sRem(INSTANCE_INDEX_KEY, existing.id);
        return true;
    }

    async getActionLayout(): Promise<SideActionSlot[]> {
        const raw = await getAuthStore().get(ACTION_LAYOUT_KEY);
        if (!raw) return [];
        try {
            const parsed = JSON.parse(raw) as SideActionSlot[];
            return Array.isArray(parsed)
                ? parsed.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
                : [];
        } catch {
            return [];
        }
    }

    async setActionLayout(slots: SideActionSlot[]): Promise<SideActionSlot[]> {
        const normalized: SideActionSlot[] = slots.map((slot, idx) => {
            if (!isFeatureRef(slot.ref, "action")) {
                throw new FeatureError(
                    `Side action slot '${slot.label}' must reference a valid feat:action:<uuid>`,
                    400,
                    "INVALID_ACTION_REF"
                );
            }
            const label = slot.label?.trim();
            if (!label || label.length > 64) {
                throw new FeatureError(
                    "Side action label must be between 1 and 64 characters",
                    400,
                    "INVALID_ACTION_LABEL"
                );
            }
            return {
                id: slot.id?.trim() || randomUUID(),
                label,
                ref: slot.ref,
                order: typeof slot.order === "number" ? slot.order : idx,
                variant: slot.variant ?? "default",
            };
        });

        normalized.sort((a, b) => a.order - b.order);
        await getAuthStore().set(ACTION_LAYOUT_KEY, JSON.stringify(normalized));
        return normalized;
    }
}

export const featureInstanceStore = new FeatureInstanceStore(featureRegistry);
