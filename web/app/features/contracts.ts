export const FEATURE_PREAMBLE = "feat" as const;

export const FEATURE_KINDS = ["price", "action", "discount", "payment"] as const;
export type FeatureKind = (typeof FEATURE_KINDS)[number];

export type FeatureRef<K extends FeatureKind = FeatureKind> =
    | `${typeof FEATURE_PREAMBLE}:${K}:${string}`
    | `${typeof FEATURE_PREAMBLE}:${K}:${string}#${string}`;

export type Resolvable<TValue, K extends FeatureKind> = TValue | FeatureRef<K>;
export type ItemPrice = Resolvable<number, "price">;

export interface ParsedFeatureRef<K extends FeatureKind = FeatureKind> {
    raw: FeatureRef<K>;
    kind: K;
    uuid: string;
    exportName: string;
}

export const BUILTIN_FEATURE_IDS = {
    weightPricing: "10000000-0000-4000-8000-000000000001",
    percentDiscountPrice: "10000000-0000-4000-8000-000000000002",
    cartDiscountAction: "20000000-0000-4000-8000-000000000001",
    voidCartAction: "20000000-0000-4000-8000-000000000002",
} as const;

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPORT_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

export function isFeatureKind(value: string): value is FeatureKind {
    return (FEATURE_KINDS as readonly string[]).includes(value);
}

export function parseFeatureRef<K extends FeatureKind = FeatureKind>(
    value: unknown,
    expectedKind?: K
): ParsedFeatureRef<K> | null {
    if (typeof value !== "string" || !value.startsWith(`${FEATURE_PREAMBLE}:`)) {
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

export function isFeatureRef<K extends FeatureKind = FeatureKind>(
    value: unknown,
    expectedKind?: K
): value is FeatureRef<K> {
    return parseFeatureRef(value, expectedKind) !== null;
}

export function formatFeatureRef<K extends FeatureKind>(
    kind: K,
    uuid: string,
    exportName?: string
): FeatureRef<K> {
    const normalized = uuid.trim().toLowerCase();
    if (exportName && exportName !== "default") {
        return `${FEATURE_PREAMBLE}:${kind}:${normalized}#${exportName}`;
    }
    return `${FEATURE_PREAMBLE}:${kind}:${normalized}`;
}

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

export interface FeatureManifest {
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
    uiMeta?: FeatureUiMeta;
}

export interface FeatureInstance {
    id: string;
    ref: FeatureRef;
    featureId: string;
    featureSlug: string;
    kind: FeatureKind;
    name: string;
    config: Record<string, unknown>;
    enabled: boolean;
}

export interface SideActionSlot {
    id: string;
    label: string;
    ref: FeatureRef<"action">;
    order: number;
    variant?: "default" | "danger" | "primary";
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

export interface ActionResult {
    ok: boolean;
    message?: string;
    cartPatch?: CartPatch;
    uiHint?: string;
    data?: Record<string, unknown>;
}

export interface DispatchOutcome<TResult = unknown> {
    ref: FeatureRef;
    kind: FeatureKind;
    featureId: string;
    featureSlug: string;
    instanceId: string | null;
    exportName: string;
    result: TResult;
}

export interface CartLineSummary {
    itemId: string;
    name?: string;
    quantity: number;
    unitPrice: number;
    priceRef?: FeatureRef<"price">;
    featureInput?: Record<string, unknown>;
}

export interface FeatureModalController {
    promptWeight: (opts: {
        itemName: string;
        unit: string;
        ratePerUnit?: number | null;
    }) => Promise<{ weight: number } | null>;
    confirmAction: (opts: {
        title: string;
        message: string;
        confirmLabel?: string;
        danger?: boolean;
        allowReason?: boolean;
        reasonPresets?: string[];
    }) => Promise<{ confirmed: true; reason?: string } | null>;
    promptFields: (opts: {
        title: string;
        subtitle?: string;
        fields: FeatureInputFieldMeta[];
    }) => Promise<Record<string, unknown> | null>;
}

export interface ClientActionUiContext {
    cart: CartLineSummary[];
    activeItemId?: string | null;
    applyCartPatch: (patch: CartPatch) => void;
    notify?: (message: string, isError?: boolean) => void;
    modal?: FeatureModalController;
}

export interface ClientFeatureHandler {
    featureId: string;
    kind: FeatureKind;
    collectInput?: (params: {
        manifest?: FeatureManifest;
        instance?: FeatureInstance;
        itemName?: string;
        modal?: FeatureModalController;
    }) => Promise<Record<string, unknown> | null>;
    onResult?: (outcome: DispatchOutcome<any>, uiContext: ClientActionUiContext) => void;
}
