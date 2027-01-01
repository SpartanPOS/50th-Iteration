import { z } from "zod";
import type { AuthContext } from "../auth/middleware.ts";

export const FEATURE_PREAMBLE = "feat" as const;

export const FEATURE_KINDS = ["price", "action", "discount", "payment"] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];

export type FeatureRef<K extends FeatureKind = FeatureKind> =
    | `${typeof FEATURE_PREAMBLE}:${K}:${string}`
    | `${typeof FEATURE_PREAMBLE}:${K}:${string}#${string}`;

export type Resolvable<TValue, K extends FeatureKind> = TValue | FeatureRef<K>;

export interface ParsedFeatureRef<K extends FeatureKind = FeatureKind> {
    raw: FeatureRef<K>;
    kind: K;
    uuid: string;
    exportName: string;
}

export const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EXPORT_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

export function isFeatureKind(value: string): value is FeatureKind {
    return (FEATURE_KINDS as readonly string[]).includes(value);
}

/**
 * Parses a typed feature reference of the form `feat:<kind>:<uuid>[#<exportName>]`.
 * Returns `null` if the value is not a valid feature reference or does not match `expectedKind`.
 */
export function parseFeatureRef<K extends FeatureKind = FeatureKind>(
    value: unknown,
    expectedKind?: K
): ParsedFeatureRef<K> | null {
    if (typeof value !== "string") {
        return null;
    }

    if (!value.startsWith(`${FEATURE_PREAMBLE}:`)) {
        return null;
    }

    const parts = value.split(":");
    if (parts.length !== 3) {
        return null;
    }

    const [preamble, rawKind, uuidAndExport] = parts;
    if (preamble !== FEATURE_PREAMBLE || !rawKind || !uuidAndExport) {
        return null;
    }

    if (!isFeatureKind(rawKind)) {
        return null;
    }

    if (expectedKind !== undefined && rawKind !== expectedKind) {
        return null;
    }

    const hashIndex = uuidAndExport.indexOf("#");
    let uuid = uuidAndExport;
    let exportName = "default";

    if (hashIndex !== -1) {
        uuid = uuidAndExport.slice(0, hashIndex);
        exportName = uuidAndExport.slice(hashIndex + 1);
        if (!EXPORT_NAME_REGEX.test(exportName)) {
            return null;
        }
    }

    if (!UUID_REGEX.test(uuid)) {
        return null;
    }

    return {
        raw: value as FeatureRef<K>,
        kind: rawKind as K,
        uuid: uuid.toLowerCase(),
        exportName,
    };
}

/**
 * Fast prefix + structure check for a typed feature reference.
 */
export function isFeatureRef<K extends FeatureKind = FeatureKind>(
    value: unknown,
    expectedKind?: K
): value is FeatureRef<K> {
    return parseFeatureRef(value, expectedKind) !== null;
}

/**
 * Builds a canonical `feat:<kind>:<uuid>[#<exportName>]` reference string.
 */
export function formatFeatureRef<K extends FeatureKind>(
    kind: K,
    uuid: string,
    exportName?: string
): FeatureRef<K> {
    const normalizedUuid = uuid.trim().toLowerCase();
    if (!UUID_REGEX.test(normalizedUuid)) {
        throw new FeatureError(`Invalid feature UUID: ${uuid}`, 400, "INVALID_UUID");
    }

    if (exportName && exportName !== "default") {
        if (!EXPORT_NAME_REGEX.test(exportName)) {
            throw new FeatureError(
                `Invalid feature export name: ${exportName}`,
                400,
                "INVALID_EXPORT_NAME"
            );
        }
        return `${FEATURE_PREAMBLE}:${kind}:${normalizedUuid}#${exportName}`;
    }

    return `${FEATURE_PREAMBLE}:${kind}:${normalizedUuid}`;
}

/**
 * Zod validator for `feat:<kind>:<uuid>[#<exportName>]`.
 */
export function featureRefSchema<K extends FeatureKind = FeatureKind>(expectedKind?: K) {
    return z.custom<FeatureRef<K>>(
        (val) => isFeatureRef(val, expectedKind),
        {
            message: expectedKind
                ? `Expected a valid feat:${expectedKind}:<uuid> reference`
                : `Expected a valid feat:<kind>:<uuid> reference`,
        }
    );
}

/**
 * Zod union helper for any slot that accepts either a static value or a typed feature ref.
 */
export function resolvableSchema<T extends z.ZodTypeAny, K extends FeatureKind>(
    valueSchema: T,
    kind: K
) {
    return z.union([valueSchema, featureRefSchema(kind)]);
}

// ---------------------------------------------------------------------------
// Feature Slot Context & Result Contracts
// ---------------------------------------------------------------------------

export interface CartLineSummary {
    itemId: string;
    name?: string;
    quantity: number;
    unitPrice: number;
    priceRef?: FeatureRef<"price">;
    featureInput?: Record<string, unknown>;
}

export interface PriceContext {
    itemId?: string;
    itemName?: string;
    quantity: number;
    input?: Record<string, unknown>;
    cart?: CartLineSummary[];
    auth?: AuthContext | null;
}

export interface PriceResult {
    unitPrice: number;
    totalPrice: number;
    displayLabel?: string;
    metadata?: Record<string, unknown>;
}

export interface CartPatch {
    clearCart?: boolean;
    discountPercent?: number;
    discountAmount?: number;
    discountLabel?: string;
}

export interface ActionContext {
    cart: CartLineSummary[];
    activeItemId?: string | null;
    input?: Record<string, unknown>;
    auth?: AuthContext | null;
}

export interface ActionResult {
    ok: boolean;
    message?: string;
    cartPatch?: CartPatch;
    uiHint?: string;
    data?: Record<string, unknown>;
}

export interface DiscountContext {
    subtotal: number;
    cart: CartLineSummary[];
    input?: Record<string, unknown>;
    auth?: AuthContext | null;
}

export interface DiscountResult {
    discountAmount: number;
    finalSubtotal: number;
    label?: string;
    metadata?: Record<string, unknown>;
}

export interface PaymentContext {
    amountCents: number;
    currency: string;
    cart: CartLineSummary[];
    input?: Record<string, unknown>;
    auth?: AuthContext | null;
}

export interface PaymentResult {
    ok: boolean;
    transactionId?: string;
    message?: string;
    metadata?: Record<string, unknown>;
}

export interface FeatureContextMap {
    price: PriceContext;
    action: ActionContext;
    discount: DiscountContext;
    payment: PaymentContext;
}

export interface FeatureResultMap {
    price: PriceResult;
    action: ActionResult;
    discount: DiscountResult;
    payment: PaymentResult;
}

export type FeatureHandler<
    K extends FeatureKind = FeatureKind,
    TConfig = Record<string, unknown>,
> = (
    context: FeatureContextMap[K],
    config: TConfig
) => FeatureResultMap[K] | Promise<FeatureResultMap[K]>;

export interface FeatureInputFieldMeta {
    key: string;
    label: string;
    type: "number" | "text";
    required?: boolean;
    min?: number;
    step?: number;
    placeholder?: string;
}

export interface FeatureUiMeta {
    requiresInput?: boolean;
    inputFields?: FeatureInputFieldMeta[];
    defaultPriceLabel?: string;
    confirmMessage?: string;
}

export interface BackendFeatureDefinition<
    K extends FeatureKind = FeatureKind,
    TConfig = Record<string, unknown>,
> {
    /** Stable deterministic UUID (never randomUUID() at startup) */
    id: string;
    /** Stable human-readable identifier (e.g. "pos.price.weight") */
    slug: string;
    kind: K;
    name: string;
    description: string;
    configSchema: z.ZodType<TConfig>;
    defaultConfig?: TConfig;
    requiredPermissions?: string[];
    permissionMode?: "all" | "any";
    uiMeta?: FeatureUiMeta;
    exports: {
        default: FeatureHandler<K, TConfig>;
        [exportName: string]: FeatureHandler<K, TConfig>;
    };
}

export interface PublicFeatureManifest {
    id: string;
    ref: FeatureRef;
    slug: string;
    kind: FeatureKind;
    name: string;
    description: string;
    requiredPermissions: string[];
    permissionMode: "all" | "any";
    exportNames: string[];
    defaultConfig?: Record<string, unknown>;
    configJsonSchema?: Record<string, unknown>;
    enabled?: boolean;
    moduleId?: string;
    uiMeta?: FeatureUiMeta;
}

export interface FeatureInstanceRecord {
    id: string;
    ref: FeatureRef;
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

export interface SideActionSlot {
    id: string;
    label: string;
    ref: FeatureRef<"action">;
    order: number;
    variant?: "default" | "danger" | "primary";
}

// ---------------------------------------------------------------------------
// Typed Error Classes
// ---------------------------------------------------------------------------

export class FeatureError extends Error {
    statusCode: number;
    code: string;
    details?: Record<string, unknown>;

    constructor(
        message: string,
        statusCode: number = 400,
        code: string = "FEATURE_ERROR",
        details?: Record<string, unknown>
    ) {
        super(message);
        this.name = "FeatureError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}

export class FeatureNotFoundError extends FeatureError {
    constructor(message: string, details?: Record<string, unknown>) {
        super(message, 404, "FEATURE_NOT_FOUND", details);
        this.name = "FeatureNotFoundError";
    }
}

export class FeatureKindMismatchError extends FeatureError {
    constructor(expected: FeatureKind, actual: string, details?: Record<string, unknown>) {
        super(
            `Feature kind mismatch: expected '${expected}', got '${actual}'`,
            400,
            "FEATURE_KIND_MISMATCH",
            details
        );
        this.name = "FeatureKindMismatchError";
    }
}

export class FeatureConfigError extends FeatureError {
    constructor(message: string, details?: Record<string, unknown>) {
        super(message, 400, "FEATURE_INVALID_CONFIG", details);
        this.name = "FeatureConfigError";
    }
}

export class FeatureForbiddenError extends FeatureError {
    constructor(message: string, details?: Record<string, unknown>) {
        super(message, 403, "FEATURE_FORBIDDEN", details);
        this.name = "FeatureForbiddenError";
    }
}

export class FeatureDisabledError extends FeatureError {
    constructor(message: string, details?: Record<string, unknown>) {
        super(message, 409, "FEATURE_DISABLED", details);
        this.name = "FeatureDisabledError";
    }
}
