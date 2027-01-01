import { getAuthStore } from "../auth/store.ts";
import {
    formatFeatureRef,
    type PublicFeatureManifest,
} from "../features/contracts.ts";
import { featureInstanceStore, type FeatureInstanceStore } from "../features/instance.store.ts";
import { featureRegistry, type FeatureRegistry } from "../features/registry.ts";
import { builtinModules } from "./builtin-modules.ts";
import {
    ModuleConflictError,
    ModuleNotFoundError,
    ModuleValidationError,
    zodSchemaToJsonSchema,
    type DiscoveredModuleEntry,
    type ModuleSource,
    type ModuleStateRecord,
    type PublicModuleSummary,
    type SpartanModuleDefinition,
} from "./contracts.ts";
import { DEFAULT_SPARTAN_MODULES_DIR, discoverSpartanModules } from "./loader.ts";

const MODULE_INDEX_KEY = "modules:index";
const MODULE_STATE_PREFIX = "modules:state:";

export interface ModuleManagerOptions {
    registry?: FeatureRegistry;
    instanceStore?: FeatureInstanceStore;
    modulesDir?: string;
    builtins?: Array<SpartanModuleDefinition<any>>;
}

export interface InstallModuleOptions {
    enabled?: boolean;
    settings?: Record<string, unknown>;
}

export interface UninstallModuleOptions {
    force?: boolean;
    deleteInstances?: boolean;
}

export interface ListModulesFilter {
    source?: ModuleSource;
    installed?: boolean;
}

export class ModuleManager {
    private registry: FeatureRegistry;
    private instanceStore: FeatureInstanceStore;
    private modulesDir: string;
    private builtins: Array<SpartanModuleDefinition<any>>;

    private catalog = new Map<string, DiscoveredModuleEntry>();
    private initialized = false;

    constructor(options: ModuleManagerOptions = {}) {
        this.registry = options.registry ?? featureRegistry;
        this.instanceStore = options.instanceStore ?? featureInstanceStore;
        this.modulesDir = options.modulesDir ?? DEFAULT_SPARTAN_MODULES_DIR;
        this.builtins = options.builtins ?? builtinModules;
    }

    reset(): void {
        this.catalog.clear();
        this.initialized = false;
    }

    async initialize(): Promise<void> {
        if (this.initialized) return;
        await this.loadCatalog(false);
        await this.syncAllInstalledToRegistry();
        this.initialized = true;
    }

    async rescan(): Promise<PublicModuleSummary[]> {
        const previousIds = new Set(this.catalog.keys());
        const previousFeatureIds = new Map<string, string[]>();
        for (const [id, entry] of this.catalog.entries()) {
            if (entry.ok) {
                previousFeatureIds.set(
                    id,
                    entry.definition.features.map((f) => f.id)
                );
            }
        }

        await this.loadCatalog(true);

        // Unregister features for any external module directory that was removed from disk
        for (const oldId of previousIds) {
            if (!this.catalog.has(oldId)) {
                for (const featureId of previousFeatureIds.get(oldId) ?? []) {
                    this.registry.unregister(featureId);
                }
            }
        }

        await this.syncAllInstalledToRegistry();
        this.initialized = true;
        return this.listModules();
    }

    private async ensureInitialized(): Promise<void> {
        if (!this.initialized) {
            await this.initialize();
        }
    }

    private async loadCatalog(bustCache: boolean): Promise<void> {
        const nextCatalog = new Map<string, DiscoveredModuleEntry>();

        for (const def of this.builtins) {
            nextCatalog.set(def.id.toLowerCase(), { ok: true, definition: def });
        }

        const externalEntries = await discoverSpartanModules(this.modulesDir, { bustCache });
        for (const entry of externalEntries) {
            const id = entry.ok ? entry.definition.id.toLowerCase() : entry.id.toLowerCase();
            if (nextCatalog.has(id)) {
                nextCatalog.set(`${id}__conflict`, {
                    ok: false,
                    id,
                    name: entry.ok ? entry.definition.name : entry.name,
                    directory: entry.ok ? (entry.definition.directory ?? id) : entry.directory,
                    source: "spartan_module",
                    loadError: `Duplicate module ID '${id}' conflicts with an existing module`,
                });
                continue;
            }
            nextCatalog.set(id, entry);
        }

        this.catalog = nextCatalog;
    }

    private async readPersistedState(moduleId: string): Promise<ModuleStateRecord | null> {
        const raw = await getAuthStore().get(`${MODULE_STATE_PREFIX}${moduleId}`);
        if (!raw) return null;
        try {
            return JSON.parse(raw) as ModuleStateRecord;
        } catch {
            return null;
        }
    }

    private async writePersistedState(state: ModuleStateRecord): Promise<void> {
        const store = getAuthStore();
        await store.set(`${MODULE_STATE_PREFIX}${state.moduleId}`, JSON.stringify(state));
        await store.sAdd(MODULE_INDEX_KEY, state.moduleId);
    }

    private async getEffectiveState(def: SpartanModuleDefinition<any>): Promise<ModuleStateRecord> {
        const persisted = await this.readPersistedState(def.id);
        if (persisted) {
            const parsed = def.settingsSchema.safeParse(persisted.settings);
            return {
                ...persisted,
                settings: parsed.success
                    ? (parsed.data as Record<string, unknown>)
                    : { ...def.defaultSettings },
            };
        }

        const defaultInstalled = def.source === "builtin";
        const now = new Date().toISOString();
        return {
            moduleId: def.id,
            installed: defaultInstalled,
            enabled: defaultInstalled,
            settings: { ...def.defaultSettings },
            installedAt: defaultInstalled ? now : null,
            updatedAt: now,
            touchedBy: "system",
        };
    }

    private syncDefinitionToRegistry(
        def: SpartanModuleDefinition<any>,
        state: ModuleStateRecord
    ): void {
        if (!state.installed) {
            for (const feature of def.features) {
                this.registry.unregister(feature.id);
            }
            return;
        }

        for (const feature of def.features) {
            this.registry.register(feature as any, {
                overwrite: true,
                moduleId: def.id,
                enabled: state.enabled,
                defaultConfigOverride: def.syncFeatureDefaults ? state.settings : undefined,
            });
        }
    }

    private async syncAllInstalledToRegistry(): Promise<void> {
        for (const entry of this.catalog.values()) {
            if (!entry.ok) continue;
            const state = await this.getEffectiveState(entry.definition);
            this.syncDefinitionToRegistry(entry.definition, state);
        }
    }

    private buildFeatureManifestsForModule(
        def: SpartanModuleDefinition<any>,
        state: ModuleStateRecord
    ): PublicFeatureManifest[] {
        return def.features.map((feat) => {
            const effectiveDefault =
                def.syncFeatureDefaults && Object.keys(state.settings).length > 0
                    ? { ...state.settings }
                    : feat.defaultConfig
                      ? { ...(feat.defaultConfig as Record<string, unknown>) }
                      : undefined;

            return {
                id: feat.id.trim().toLowerCase(),
                ref: formatFeatureRef(feat.kind, feat.id),
                slug: feat.slug.trim().toLowerCase(),
                kind: feat.kind,
                name: feat.name,
                description: feat.description,
                requiredPermissions: [...(feat.requiredPermissions ?? [])],
                permissionMode: feat.permissionMode ?? "all",
                exportNames: Object.keys(feat.exports),
                defaultConfig: effectiveDefault,
                configJsonSchema: zodSchemaToJsonSchema(feat.configSchema),
                enabled: state.installed && state.enabled,
                moduleId: def.id,
                uiMeta: feat.uiMeta,
            };
        });
    }

    private async toSummary(
        entry: DiscoveredModuleEntry,
        instanceCountsByFeatureId: Map<string, number>
    ): Promise<PublicModuleSummary> {
        if (!entry.ok) {
            return {
                id: entry.id,
                name: entry.name,
                version: "0.0.0",
                description: "Failed to load module definition",
                source: entry.source,
                directory: entry.directory,
                tags: [],
                installed: false,
                enabled: false,
                installedAt: null,
                updatedAt: null,
                touchedBy: null,
                loadError: entry.loadError,
                settings: {},
                defaultSettings: {},
                settingsJsonSchema: { type: "object", properties: {} },
                features: [],
                instanceCount: 0,
            };
        }

        const def = entry.definition;
        const state = await this.getEffectiveState(def);
        const instanceCount = def.features.reduce(
            (sum, feat) => sum + (instanceCountsByFeatureId.get(feat.id.toLowerCase()) ?? 0),
            0
        );

        return {
            id: def.id,
            name: def.name,
            version: def.version,
            description: def.description,
            source: def.source,
            ...(def.directory ? { directory: def.directory } : {}),
            ...(def.author ? { author: def.author } : {}),
            tags: [...(def.tags ?? [])],
            installed: state.installed,
            enabled: state.installed && state.enabled,
            installedAt: state.installedAt,
            updatedAt: state.updatedAt,
            touchedBy: state.touchedBy,
            settings: state.settings,
            defaultSettings: { ...def.defaultSettings },
            settingsJsonSchema: zodSchemaToJsonSchema(def.settingsSchema),
            features: this.buildFeatureManifestsForModule(def, state),
            instanceCount,
        };
    }

    private async getInstanceCountsByFeatureId(): Promise<Map<string, number>> {
        const instances = await this.instanceStore.list();
        const counts = new Map<string, number>();
        for (const inst of instances) {
            const fid = inst.featureId.toLowerCase();
            counts.set(fid, (counts.get(fid) ?? 0) + 1);
        }
        return counts;
    }

    async listModules(filter?: ListModulesFilter): Promise<PublicModuleSummary[]> {
        await this.ensureInitialized();
        const counts = await this.getInstanceCountsByFeatureId();
        const summaries: PublicModuleSummary[] = [];

        for (const entry of this.catalog.values()) {
            const summary = await this.toSummary(entry, counts);
            if (filter?.source && summary.source !== filter.source) continue;
            if (filter?.installed !== undefined && summary.installed !== filter.installed) continue;
            summaries.push(summary);
        }

        return summaries.sort((a, b) => {
            if (a.source !== b.source) return a.source === "builtin" ? -1 : 1;
            return a.name.localeCompare(b.name);
        });
    }

    async getModule(moduleId: string): Promise<PublicModuleSummary> {
        await this.ensureInitialized();
        const entry = this.catalog.get(moduleId.trim().toLowerCase());
        if (!entry) {
            throw new ModuleNotFoundError(moduleId);
        }
        const counts = await this.getInstanceCountsByFeatureId();
        return this.toSummary(entry, counts);
    }

    private getValidDefinitionOrThrow(moduleId: string): SpartanModuleDefinition<any> {
        const normalized = moduleId.trim().toLowerCase();
        const entry = this.catalog.get(normalized);
        if (!entry) {
            throw new ModuleNotFoundError(moduleId);
        }
        if (!entry.ok) {
            throw new ModuleValidationError(
                `Module '${moduleId}' failed to load: ${entry.loadError}`,
                { moduleId, loadError: entry.loadError }
            );
        }
        return entry.definition;
    }

    async installModule(
        moduleId: string,
        options: InstallModuleOptions = {},
        touchedBy: string | null = "system"
    ): Promise<PublicModuleSummary> {
        await this.ensureInitialized();
        const def = this.getValidDefinitionOrThrow(moduleId);
        const current = await this.getEffectiveState(def);

        if (current.installed) {
            throw new ModuleConflictError(`Module '${def.id}' is already installed`, {
                moduleId: def.id,
            });
        }

        const candidateSettings = options.settings ?? current.settings ?? def.defaultSettings;
        const parsed = def.settingsSchema.safeParse(candidateSettings);
        if (!parsed.success) {
            throw new ModuleValidationError(
                `Invalid initial settings for module '${def.id}'`,
                { issues: parsed.error.issues }
            );
        }

        const now = new Date().toISOString();
        const nextState: ModuleStateRecord = {
            moduleId: def.id,
            installed: true,
            enabled: options.enabled ?? true,
            settings: parsed.data as Record<string, unknown>,
            installedAt: now,
            updatedAt: now,
            touchedBy,
        };

        await this.writePersistedState(nextState);
        this.syncDefinitionToRegistry(def, nextState);

        const counts = await this.getInstanceCountsByFeatureId();
        return this.toSummary({ ok: true, definition: def }, counts);
    }

    async uninstallModule(
        moduleId: string,
        options: UninstallModuleOptions = {},
        touchedBy: string | null = "system"
    ): Promise<PublicModuleSummary> {
        await this.ensureInitialized();
        const def = this.getValidDefinitionOrThrow(moduleId);
        const current = await this.getEffectiveState(def);

        if (!current.installed) {
            throw new ModuleConflictError(`Module '${def.id}' is not installed`, {
                moduleId: def.id,
            });
        }

        const featureIdSet = new Set(def.features.map((f) => f.id.toLowerCase()));
        const allInstances = await this.instanceStore.list();
        const dependentInstances = allInstances.filter((inst) =>
            featureIdSet.has(inst.featureId.toLowerCase())
        );

        if (dependentInstances.length > 0 && !options.force) {
            throw new ModuleConflictError(
                `Module '${def.name}' has ${dependentInstances.length} configured feature instance(s). Remove them first or confirm force uninstall.`,
                {
                    moduleId: def.id,
                    instanceCount: dependentInstances.length,
                    dependentInstances: dependentInstances.map((i) => ({
                        id: i.id,
                        name: i.name,
                        ref: i.ref,
                    })),
                }
            );
        }

        if (options.deleteInstances && dependentInstances.length > 0) {
            for (const inst of dependentInstances) {
                await this.instanceStore.delete(inst.id);
            }
        }

        const now = new Date().toISOString();
        const nextState: ModuleStateRecord = {
            moduleId: def.id,
            installed: false,
            enabled: false,
            settings: current.settings,
            installedAt: null,
            updatedAt: now,
            touchedBy,
        };

        await this.writePersistedState(nextState);
        this.syncDefinitionToRegistry(def, nextState);

        const counts = await this.getInstanceCountsByFeatureId();
        return this.toSummary({ ok: true, definition: def }, counts);
    }

    async setModuleEnabled(
        moduleId: string,
        enabled: boolean,
        touchedBy: string | null = "system"
    ): Promise<PublicModuleSummary> {
        await this.ensureInitialized();
        const def = this.getValidDefinitionOrThrow(moduleId);
        const current = await this.getEffectiveState(def);

        if (!current.installed) {
            throw new ModuleConflictError(
                `Module '${def.id}' must be installed before enabling or disabling`,
                { moduleId: def.id }
            );
        }

        const nextState: ModuleStateRecord = {
            ...current,
            enabled,
            updatedAt: new Date().toISOString(),
            touchedBy,
        };

        await this.writePersistedState(nextState);
        this.syncDefinitionToRegistry(def, nextState);

        const counts = await this.getInstanceCountsByFeatureId();
        return this.toSummary({ ok: true, definition: def }, counts);
    }

    async updateModuleSettings(
        moduleId: string,
        settings: Record<string, unknown>,
        touchedBy: string | null = "system"
    ): Promise<PublicModuleSummary> {
        await this.ensureInitialized();
        const def = this.getValidDefinitionOrThrow(moduleId);
        const current = await this.getEffectiveState(def);

        const parsed = def.settingsSchema.safeParse(settings);
        if (!parsed.success) {
            throw new ModuleValidationError(
                `Invalid settings for module '${def.id}'`,
                { issues: parsed.error.issues }
            );
        }

        const nextState: ModuleStateRecord = {
            ...current,
            settings: parsed.data as Record<string, unknown>,
            updatedAt: new Date().toISOString(),
            touchedBy,
        };

        await this.writePersistedState(nextState);
        this.syncDefinitionToRegistry(def, nextState);

        const counts = await this.getInstanceCountsByFeatureId();
        return this.toSummary({ ok: true, definition: def }, counts);
    }

    async resetModuleSettings(
        moduleId: string,
        touchedBy: string | null = "system"
    ): Promise<PublicModuleSummary> {
        await this.ensureInitialized();
        const def = this.getValidDefinitionOrThrow(moduleId);
        return this.updateModuleSettings(moduleId, { ...def.defaultSettings }, touchedBy);
    }
}

export const moduleManager = new ModuleManager();
