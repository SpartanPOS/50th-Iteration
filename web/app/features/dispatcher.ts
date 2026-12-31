import { dispatchBackendFeature } from "./api";
import {
    BUILTIN_FEATURE_IDS,
    isFeatureRef,
    parseFeatureRef,
    type ActionResult,
    type ClientActionUiContext,
    type FeatureInstance,
    type FeatureManifest,
    type FeatureModalController,
    type FeatureRef,
    type ItemPrice,
    type PriceResult,
    type SideActionSlot,
} from "./contracts";
import { clientFeatureRegistry } from "./registry";
import { weightPricingUiHandler } from "./builtin/weight-pricing.ui";
import { cartDiscountUiHandler } from "./builtin/cart-discount.ui";
import { voidCartUiHandler } from "./builtin/void-cart.ui";

// Register built-in client handlers
clientFeatureRegistry.register(weightPricingUiHandler);
clientFeatureRegistry.register(cartDiscountUiHandler);
clientFeatureRegistry.register(voidCartUiHandler);

export interface FeatureCatalogCache {
    manifests: FeatureManifest[];
    instances: FeatureInstance[];
}

function findFeatureMetadata(ref: string, cache: FeatureCatalogCache): {
    featureId: string | null;
    instance?: FeatureInstance;
    manifest?: FeatureManifest;
} {
    const parsed = parseFeatureRef(ref);
    if (!parsed) {
        return { featureId: null };
    }

    const instance = cache.instances.find((inst) => inst.id.toLowerCase() === parsed.uuid);
    const featureId = instance?.featureId ?? parsed.uuid;
    const manifest = cache.manifests.find((m) => m.id.toLowerCase() === featureId.toLowerCase());

    return { featureId, instance, manifest };
}

/**
 * Formats an item's catalog price for display on POS tiles (supporting both fixed numbers and `feat:price:<uuid>`).
 */
export function formatCatalogPriceLabel(
    price: ItemPrice,
    cache: FeatureCatalogCache = { manifests: [], instances: [] }
): string {
    if (!isFeatureRef(price, "price")) {
        const numeric = typeof price === "number" ? price : Number(price ?? 0);
        return `$${(Number.isFinite(numeric) ? numeric : 0).toFixed(2)}`;
    }

    const { featureId, instance, manifest } = findFeatureMetadata(price, cache);

    if (instance) {
        if (featureId === BUILTIN_FEATURE_IDS.weightPricing) {
            const rate = Number(instance.config.ratePerUnit);
            const unit = typeof instance.config.unit === "string" ? instance.config.unit : "lb";
            if (Number.isFinite(rate)) {
                return `$${rate.toFixed(2)} / ${unit}`;
            }
        }
        if (featureId === BUILTIN_FEATURE_IDS.percentDiscountPrice) {
            const base = Number(instance.config.basePrice);
            const pct = Number(instance.config.discountPercent);
            if (Number.isFinite(base) && Number.isFinite(pct)) {
                const discounted = Math.round(base * ((100 - pct) / 100) * 100) / 100;
                return `$${discounted.toFixed(2)} (${pct}% off)`;
            }
        }
        return instance.name;
    }

    return manifest?.uiMeta?.defaultPriceLabel ?? manifest?.name ?? "Dynamic";
}

export interface ResolvedCartPrice {
    cancelled?: boolean;
    error?: string;
    unitPrice?: number;
    displayLabel?: string;
    priceRef?: FeatureRef<"price">;
    featureInput?: Record<string, unknown>;
}

/**
 * Resolves an item's price before adding it to the POS cart.
 * Static numbers resolve locally; `feat:price:<uuid>` runs any registered client UI prompt
 * and then dispatches to the backend for authoritative calculation.
 */
export async function resolveItemPriceForCart(
    item: { id: string | number; name: string; price: ItemPrice; quantity?: number },
    cache: FeatureCatalogCache,
    modal?: FeatureModalController
): Promise<ResolvedCartPrice> {
    if (!isFeatureRef(item.price, "price")) {
        const unitPrice = typeof item.price === "number" ? item.price : Number(item.price ?? 0);
        return { unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0 };
    }

    const { featureId, instance, manifest } = findFeatureMetadata(item.price, cache);
    const uiHandler = featureId ? clientFeatureRegistry.get(featureId) : undefined;

    let input: Record<string, unknown> | undefined;

    if (uiHandler?.collectInput) {
        const collected = await uiHandler.collectInput({
            manifest,
            instance,
            itemName: item.name,
            modal,
        });
        if (collected === null) {
            return { cancelled: true };
        }
        input = collected;
    } else if (manifest?.uiMeta?.requiresInput && manifest.uiMeta.inputFields?.length) {
        if (modal) {
            const collected = await modal.promptFields({
                title: manifest.name,
                subtitle: item.name,
                fields: manifest.uiMeta.inputFields,
            });
            if (collected === null) {
                return { cancelled: true };
            }
            input = collected;
        } else {
            input = {};
            for (const field of manifest.uiMeta.inputFields) {
                const raw = window.prompt(`${field.label} for ${item.name}:`, field.placeholder ?? "");
                if (raw === null) {
                    return { cancelled: true };
                }
                input[field.key] = field.type === "number" ? Number(raw) : raw;
            }
        }
    }

    const response = await dispatchBackendFeature<PriceResult>({
        ref: item.price,
        expectedKind: "price",
        context: {
            itemId: String(item.id),
            itemName: item.name,
            quantity: item.quantity ?? 1,
        },
        input,
    });

    if (!response.ok) {
        return { error: response.error };
    }

    return {
        unitPrice: response.data.result.unitPrice,
        displayLabel: response.data.result.displayLabel,
        priceRef: item.price,
        featureInput: input,
    };
}

/**
 * Executes a configured `SideActionSlot` (`feat:action:<uuid>`):
 *   1. Collects client-side input/confirmation if registered.
 *   2. Dispatches authoritatively to `POST /features/dispatch` (with RBAC enforcement).
 *   3. Applies any returned `cartPatch` and runs client `onResult` hooks.
 */
export async function executeSideActionFeature(
    slot: SideActionSlot,
    uiContext: ClientActionUiContext,
    cache: FeatureCatalogCache
): Promise<{ ok: boolean; cancelled?: boolean; message?: string }> {
    const { featureId, instance, manifest } = findFeatureMetadata(slot.ref, cache);
    const uiHandler = featureId ? clientFeatureRegistry.get(featureId) : undefined;

    let input: Record<string, unknown> | undefined;
    if (uiHandler?.collectInput) {
        const collected = await uiHandler.collectInput({
            manifest,
            instance,
            itemName: slot.label,
            modal: uiContext.modal,
        });
        if (collected === null) {
            return { ok: false, cancelled: true };
        }
        input = collected;
    }

    const response = await dispatchBackendFeature<ActionResult>({
        ref: slot.ref,
        expectedKind: "action",
        context: {
            cart: uiContext.cart,
            activeItemId: uiContext.activeItemId ?? null,
        },
        input,
    });

    if (!response.ok) {
        uiContext.notify?.(response.error, true);
        return { ok: false, message: response.error };
    }

    const actionResult = response.data.result;
    if (actionResult.cartPatch) {
        uiContext.applyCartPatch(actionResult.cartPatch);
    }

    if (uiHandler?.onResult) {
        uiHandler.onResult(response.data, uiContext);
    } else if (actionResult.message) {
        uiContext.notify?.(actionResult.message, false);
    }

    return { ok: actionResult.ok, message: actionResult.message };
}
