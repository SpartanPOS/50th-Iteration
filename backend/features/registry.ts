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
}

export class FeatureRegistry {
    private byId = new Map<string, BackendFeatureDefinition<FeatureKind, any>>();
    private bySlug = new Map<string, BackendFeatureDefinition<FeatureKind, any>>();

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
        return normalizedDef;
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

    list(kind?: FeatureKind): BackendFeatureDefinition<FeatureKind, any>[] {
        const all = Array.from(this.byId.values());
        return kind ? all.filter((f) => f.kind === kind) : all;
    }

    listPublicManifests(kind?: FeatureKind): PublicFeatureManifest[] {
        return this.list(kind).map((def) => ({
            id: def.id,
            ref: formatFeatureRef(def.kind, def.id),
            slug: def.slug,
            kind: def.kind,
            name: def.name,
            description: def.description,
            requiredPermissions: [...(def.requiredPermissions ?? [])],
            permissionMode: def.permissionMode ?? "all",
            exportNames: Object.keys(def.exports),
            defaultConfig: def.defaultConfig as Record<string, unknown> | undefined,
            uiMeta: def.uiMeta,
        }));
    }

    clear(): void {
        this.byId.clear();
        this.bySlug.clear();
    }
}

export const featureRegistry = new FeatureRegistry();
