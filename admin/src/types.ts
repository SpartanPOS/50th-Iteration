export type ModuleSource = "builtin" | "spartan_module";

export type FeatureKind = "price" | "action" | "discount" | "payment";

export interface JsonSchemaProperty {
    type?: string | string[];
    description?: string;
    default?: unknown;
    enum?: unknown[];
    minimum?: number;
    maximum?: number;
    exclusiveMinimum?: number;
    exclusiveMaximum?: number;
    minLength?: number;
    maxLength?: number;
    anyOf?: JsonSchemaProperty[];
    oneOf?: JsonSchemaProperty[];
}

export interface JsonSchemaObject {
    type?: string;
    properties?: Record<string, JsonSchemaProperty>;
    required?: string[];
    additionalProperties?: boolean | JsonSchemaProperty;
}

export interface PublicFeatureManifest {
    id: string;
    ref: string;
    slug: string;
    kind: FeatureKind;
    name: string;
    description: string;
    requiredPermissions: string[];
    permissionMode: "all" | "any";
    exportNames: string[];
    defaultConfig?: Record<string, unknown>;
    configJsonSchema?: JsonSchemaObject;
    enabled?: boolean;
    moduleId?: string;
}

export interface FeatureInstance {
    id: string;
    ref: string;
    featureId: string;
    featureSlug: string;
    kind: FeatureKind;
    name: string;
    config: Record<string, unknown>;
    enabled: boolean;
    createdAt: string;
    updatedAt: string;
    touchedBy: string | null;
}

export interface ModuleSummary {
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

export interface ModuleStats {
    total: number;
    installed: number;
    enabled: number;
    available: number;
    errors: number;
}

export interface AuthUser {
    id: string;
    username: string;
    email: string;
    roles: string[];
    isActive?: boolean;
}

export interface EffectivePermissions {
    allowed: string[];
    denied: string[];
    roles: string[];
}
