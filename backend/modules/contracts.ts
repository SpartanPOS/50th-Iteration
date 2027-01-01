import { z } from "zod";
import {
    UUID_REGEX,
    isFeatureKind,
    type BackendFeatureDefinition,
    type FeatureKind,
    type PublicFeatureManifest,
} from "../features/contracts.ts";

export type ModuleSource = "builtin" | "spartan_module";

export type JsonSchemaObject = Record<string, unknown>;

export const MODULE_ID_REGEX = /^[a-z0-9][a-z0-9._-]{1,99}$/;

export type AnyBackendFeatureDefinition =
    | BackendFeatureDefinition<"price", any>
    | BackendFeatureDefinition<"action", any>
    | BackendFeatureDefinition<"discount", any>
    | BackendFeatureDefinition<"payment", any>;

export interface SpartanModuleDefinition<TSettings = Record<string, unknown>> {
    /** Stable unique module identifier, e.g. "builtin.weight-pricing" or "spartan.flat-cart-discount" */
    id: string;
    name: string;
    version: string;
    description: string;
    source: ModuleSource;
    /** Single directory basename inside backend/spartan_modules (for external modules only) */
    directory?: string;
    author?: string;
    tags?: string[];
    /** Zod schema validating module-level settings */
    settingsSchema: z.ZodType<TSettings>;
    /** Default module-level settings */
    defaultSettings: TSettings;
    /** Features registered when this module is installed & enabled */
    features: AnyBackendFeatureDefinition[];
    /**
     * When true, the module's persisted settings act as the live default configuration
     * for its feature(s) during Tier-2 direct dispatch and as defaults for new instances.
     */
    syncFeatureDefaults?: boolean;
}

export interface ModuleStateRecord {
    moduleId: string;
    installed: boolean;
    enabled: boolean;
    settings: Record<string, unknown>;
    installedAt: string | null;
    updatedAt: string;
    touchedBy: string | null;
}

export type DiscoveredModuleEntry =
    | {
          ok: true;
          definition: SpartanModuleDefinition<any>;
      }
    | {
          ok: false;
          id: string;
          name: string;
          directory: string;
          source: "spartan_module";
          loadError: string;
      };

export interface PublicModuleSummary {
    id: string;
    name: string;
    version: string;
    description: string;
    source: ModuleSource;
    directory?: string;
    author?: string;
    tags: string[];
    installed: boolean;
    enabled: boolean;
    installedAt: string | null;
    updatedAt: string | null;
    touchedBy: string | null;
    loadError?: string;
    settings: Record<string, unknown>;
    defaultSettings: Record<string, unknown>;
    settingsJsonSchema: JsonSchemaObject;
    features: PublicFeatureManifest[];
    instanceCount: number;
}

export class ModuleError extends Error {
    statusCode: number;
    code: string;
    details?: Record<string, unknown>;

    constructor(
        message: string,
        statusCode: number = 400,
        code: string = "MODULE_ERROR",
        details?: Record<string, unknown>
    ) {
        super(message);
        this.name = "ModuleError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}

export class ModuleNotFoundError extends ModuleError {
    constructor(moduleId: string) {
        super(`Module '${moduleId}' not found`, 404, "MODULE_NOT_FOUND", { moduleId });
        this.name = "ModuleNotFoundError";
    }
}

export class ModuleValidationError extends ModuleError {
    constructor(message: string, details?: Record<string, unknown>) {
        super(message, 400, "MODULE_VALIDATION_ERROR", details);
        this.name = "ModuleValidationError";
    }
}

export class ModuleConflictError extends ModuleError {
    constructor(message: string, details?: Record<string, unknown>) {
        super(message, 409, "MODULE_CONFLICT", details);
        this.name = "ModuleConflictError";
    }
}

export function isValidModuleId(id: unknown): id is string {
    return typeof id === "string" && MODULE_ID_REGEX.test(id.trim().toLowerCase());
}

/**
 * Converts a Zod v4 schema into a clean JSON Schema object suitable for
 * dynamic form rendering in the admin module manager UI.
 */
export function zodSchemaToJsonSchema(schema: z.ZodTypeAny | undefined): JsonSchemaObject {
    if (!schema) {
        return { type: "object", properties: {} };
    }
    try {
        const toJson = (z as unknown as {
            toJSONSchema?: (s: z.ZodTypeAny, opts?: Record<string, unknown>) => JsonSchemaObject;
        }).toJSONSchema;

        if (typeof toJson === "function") {
            const generated = toJson(schema, { unrepresentable: "any" });
            if (generated && typeof generated === "object") {
                return generated;
            }
        }
    } catch {
        // Fallback below if schema contains non-representable transforms
    }
    return { type: "object", properties: {} };
}

/**
 * Runtime structural validation of a candidate SpartanModuleDefinition loaded from disk.
 */
export function validateModuleDefinition(
    candidate: unknown,
    expectedSource: ModuleSource,
    directory?: string
): SpartanModuleDefinition<any> {
    if (!candidate || typeof candidate !== "object") {
        throw new ModuleValidationError("Module export must be an object");
    }

    const raw = candidate as Record<string, unknown>;
    const rawId = typeof raw.id === "string" ? raw.id.trim().toLowerCase() : "";
    if (!isValidModuleId(rawId)) {
        throw new ModuleValidationError(
            `Invalid module id '${String(raw.id ?? "")}'. Expected lowercase alphanumeric with '.', '-', '_'`
        );
    }

    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name || name.length > 100) {
        throw new ModuleValidationError(`Module '${rawId}' must declare a non-empty name (max 100 chars)`);
    }

    const version = typeof raw.version === "string" && raw.version.trim() ? raw.version.trim() : "1.0.0";
    const description =
        typeof raw.description === "string" ? raw.description.trim() : "SpartanPOS backend module";

    const settingsSchema = raw.settingsSchema as z.ZodTypeAny | undefined;
    if (!settingsSchema || typeof settingsSchema.safeParse !== "function") {
        throw new ModuleValidationError(`Module '${rawId}' must declare a Zod settingsSchema`);
    }

    const defaultSettingsRaw = raw.defaultSettings ?? {};
    const parsedDefaults = settingsSchema.safeParse(defaultSettingsRaw);
    if (!parsedDefaults.success) {
        throw new ModuleValidationError(
            `Module '${rawId}' defaultSettings failed settingsSchema validation`,
            { issues: parsedDefaults.error.issues }
        );
    }

    if (!Array.isArray(raw.features)) {
        throw new ModuleValidationError(`Module '${rawId}' must export a features array`);
    }

    const validatedFeatures: AnyBackendFeatureDefinition[] = [];
    for (const f of raw.features) {
        if (!f || typeof f !== "object") {
            throw new ModuleValidationError(`Module '${rawId}' contains an invalid feature entry`);
        }
        const feat = f as Record<string, unknown>;
        if (typeof feat.id !== "string" || !UUID_REGEX.test(feat.id.trim())) {
            throw new ModuleValidationError(
                `Feature in module '${rawId}' must declare a valid static UUID (got '${String(feat.id ?? "")}')`
            );
        }
        if (typeof feat.slug !== "string" || !feat.slug.trim()) {
            throw new ModuleValidationError(`Feature '${feat.id}' in module '${rawId}' must declare a slug`);
        }
        if (typeof feat.kind !== "string" || !isFeatureKind(feat.kind)) {
            throw new ModuleValidationError(
                `Feature '${feat.slug}' in module '${rawId}' has invalid kind '${String(feat.kind ?? "")}'`
            );
        }
        const featSchema = feat.configSchema as z.ZodTypeAny | undefined;
        if (!featSchema || typeof featSchema.safeParse !== "function") {
            throw new ModuleValidationError(
                `Feature '${feat.slug}' in module '${rawId}' must declare a Zod configSchema`
            );
        }
        const exportsObj = feat.exports as Record<string, unknown> | undefined;
        if (!exportsObj || typeof exportsObj.default !== "function") {
            throw new ModuleValidationError(
                `Feature '${feat.slug}' in module '${rawId}' must export a default handler function`
            );
        }
        validatedFeatures.push(feat as unknown as AnyBackendFeatureDefinition);
    }

    const tags = Array.isArray(raw.tags)
        ? raw.tags.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
        : [];

    return {
        id: rawId,
        name,
        version,
        description,
        source: expectedSource,
        ...(directory ? { directory } : {}),
        ...(typeof raw.author === "string" && raw.author.trim() ? { author: raw.author.trim() } : {}),
        tags,
        settingsSchema,
        defaultSettings: parsedDefaults.data as Record<string, unknown>,
        features: validatedFeatures,
        syncFeatureDefaults:
            typeof raw.syncFeatureDefaults === "boolean"
                ? raw.syncFeatureDefaults
                : validatedFeatures.length === 1,
    };
}
