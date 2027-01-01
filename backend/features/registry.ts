import { z } from "zod";
import {
    FeatureError,
    UUID_REGEX,
    formatFeatureRef,
    type BackendFeatureDefinition,
    type FeatureKind,
    type PublicFeatureManifest,
} from "./contracts.ts";

export interface RegisterOptions {
    overwrite?: boolean;
    moduleId?: string;
    enabled?: boolean;
    defaultConfigOverride?: Record<string, unknown>;
}

interface FeatureRuntimeMeta {
    enabled: boolean;
    moduleId?: string;
    defaultConfigOverride?: Record<string, unknown>;
}

function safeToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
    try {
        const toJson = (z as unknown as {
            toJSONSchema?: (s: z.ZodTypeAny, opts?: Record<string, unknown>) => Record<string, unknown>;
        }).toJSONSchema;
        if (typeof toJson === "function") {
            const result = toJson(schema, { unrepresentable: "any" });
            if (result && typeof result === "object") {
                return result;
            }
        }
    } catch {
        // Fallback below
    }
    return { type: "object", properties: {} };
}

export class FeatureRegistry {
    private byId = new Map<string, BackendFeatureDefinition<FeatureKind, any>>();
    private bySlug = new Map<string, BackendFeatureDefinition<FeatureKind, any>>();
    private runtimeMeta = new Map<string, FeatureRuntimeMeta>();

    register<K extends FeatureKind, TConfig>(
        definition: BackendFeatureDefinition<K, TConfig>,
        options: RegisterOptions = {}
    ): BackendFeatureDefinition<K, TConfig> {
        const normalizedId = definition.id.trim().toLowerCase();
        const normalizedSlug = definition.slug.trim().toLowerCase();

        if (!UUID_REGEX.test(normalizedId)) {
            throw new FeatureError(
                `Feature '${definition.slug}' must declare a valid static UUID (got '${definition.id}')`,
                500,
                "INVALID_FEATURE_UUID"
            );
        }

        if (!definition.exports || typeof definition.exports.default !== "function") {
            throw new FeatureError(
                `Feature '${definition.slug}' must export a 'default' handler function`,
                500,
                "MISSING_DEFAULT_EXPORT"
            );
        }

        if (!options.overwrite) {
            const existingById = this.byId.get(normalizedId);
            if (existingById) {
                throw new FeatureError(
                    `Duplicate feature UUID '${normalizedId}' already registered by '${existingById.slug}'`,
                    500,
                    "DUPLICATE_FEATURE_UUID"
                );
            }

            const existingBySlug = this.bySlug.get(normalizedSlug);
            if (existingBySlug) {
                throw new FeatureError(
                    `Duplicate feature slug '${normalizedSlug}' already registered`,
                    500,
                    "DUPLICATE_FEATURE_SLUG"
                );
            }
        }

        const normalizedDef: BackendFeatureDefinition<K, TConfig> = {
            ...definition,
            id: normalizedId,
            slug: normalizedSlug,
        };

        this.byId.set(
            normalizedId,
            normalizedDef as unknown as BackendFeatureDefinition<FeatureKind, any>
        );
        this.bySlug.set(
            normalizedSlug,
            normalizedDef as unknown as BackendFeatureDefinition<FeatureKind, any>
        );

        const prevMeta = this.runtimeMeta.get(normalizedId);
        this.runtimeMeta.set(normalizedId, {
            enabled: options.enabled ?? prevMeta?.enabled ?? true,
            moduleId: options.moduleId ?? prevMeta?.moduleId,
            defaultConfigOverride:
                options.defaultConfigOverride !== undefined
                    ? { ...options.defaultConfigOverride }
                    : prevMeta?.defaultConfigOverride,
        });

        return normalizedDef;
    }

    unregister(id: string): boolean {
        const normalizedId = id.trim().toLowerCase();
        const existing = this.byId.get(normalizedId);
        if (!existing) {
            this.runtimeMeta.delete(normalizedId);
            return false;
        }
        this.byId.delete(normalizedId);
        if (this.bySlug.get(existing.slug)?.id === normalizedId) {
            this.bySlug.delete(existing.slug);
        }
        this.runtimeMeta.delete(normalizedId);
        return true;
    }

    setFeatureEnabled(id: string, enabled: boolean): void {
        const normalizedId = id.trim().toLowerCase();
        const prev = this.runtimeMeta.get(normalizedId);
        this.runtimeMeta.set(normalizedId, {
            enabled,
            moduleId: prev?.moduleId,
            defaultConfigOverride: prev?.defaultConfigOverride,
        });
    }

    isFeatureEnabled(id: string): boolean {
        const normalizedId = id.trim().toLowerCase();
        const meta = this.runtimeMeta.get(normalizedId);
        return meta ? meta.enabled : true;
    }

    setDefaultConfigOverride(id: string, config: Record<string, unknown> | undefined): void {
        const normalizedId = id.trim().toLowerCase();
        const prev = this.runtimeMeta.get(normalizedId);
        this.runtimeMeta.set(normalizedId, {
            enabled: prev?.enabled ?? true,
            moduleId: prev?.moduleId,
            defaultConfigOverride: config ? { ...config } : undefined,
        });
    }

    getEffectiveDefaultConfig(id: string): Record<string, unknown> {
        const normalizedId = id.trim().toLowerCase();
        const meta = this.runtimeMeta.get(normalizedId);
        if (meta?.defaultConfigOverride) {
            return { ...meta.defaultConfigOverride };
        }
        const def = this.byId.get(normalizedId);
        return def?.defaultConfig ? { ...(def.defaultConfig as Record<string, unknown>) } : {};
    }

    getModuleId(id: string): string | undefined {
        return this.runtimeMeta.get(id.trim().toLowerCase())?.moduleId;
    }

    get(id: string): BackendFeatureDefinition<FeatureKind, any> | undefined {
        return this.byId.get(id.trim().toLowerCase());
    }

    getBySlug(slug: string): BackendFeatureDefinition<FeatureKind, any> | undefined {
        return this.bySlug.get(slug.trim().toLowerCase());
    }

    has(id: string): boolean {
        return this.byId.has(id.trim().toLowerCase());
    }

    list(kind?: FeatureKind, options?: { includeDisabled?: boolean }): BackendFeatureDefinition<FeatureKind, any>[] {
        const includeDisabled = options?.includeDisabled ?? false;
        const all = Array.from(this.byId.values());
        return all.filter((f) => {
            if (kind && f.kind !== kind) return false;
            if (!includeDisabled && !this.isFeatureEnabled(f.id)) return false;
            return true;
        });
    }

    toPublicManifest(def: BackendFeatureDefinition<FeatureKind, any>): PublicFeatureManifest {
        const effectiveDefault = this.getEffectiveDefaultConfig(def.id);
        return {
            id: def.id,
            ref: formatFeatureRef(def.kind, def.id),
            slug: def.slug,
            kind: def.kind,
            name: def.name,
            description: def.description,
            requiredPermissions: [...(def.requiredPermissions ?? [])],
            permissionMode: def.permissionMode ?? "all",
            exportNames: Object.keys(def.exports),
            defaultConfig:
                Object.keys(effectiveDefault).length > 0
                    ? effectiveDefault
                    : (def.defaultConfig as Record<string, unknown> | undefined),
            configJsonSchema: safeToJsonSchema(def.configSchema),
            enabled: this.isFeatureEnabled(def.id),
            moduleId: this.getModuleId(def.id),
            uiMeta: def.uiMeta,
        };
    }

    listPublicManifests(
        kind?: FeatureKind,
        options?: { includeDisabled?: boolean }
    ): PublicFeatureManifest[] {
        return this.list(kind, options).map((def) => this.toPublicManifest(def));
    }

    clear(): void {
        this.byId.clear();
        this.bySlug.clear();
        this.runtimeMeta.clear();
    }
}

export const featureRegistry = new FeatureRegistry();
