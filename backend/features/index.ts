import {
    formatFeatureRef,
    type SideActionSlot,
} from "./contracts.ts";
import { featureRegistry, type FeatureRegistry } from "./registry.ts";
import {
    WEIGHT_PRICING_FEATURE_ID,
    weightPricingFeature,
} from "./builtin/weight-pricing.feature.ts";
import {
    PERCENT_DISCOUNT_PRICE_FEATURE_ID,
    percentDiscountPriceFeature,
} from "./builtin/percent-discount-price.feature.ts";
import {
    CART_DISCOUNT_ACTION_ID,
    cartDiscountActionFeature,
} from "./builtin/cart-discount.action.ts";
import {
    VOID_CART_ACTION_ID,
    voidCartActionFeature,
} from "./builtin/void-cart.action.ts";

export * from "./contracts.ts";
export * from "./registry.ts";
export * from "./instance.store.ts";
export * from "./dispatcher.ts";
export {
    WEIGHT_PRICING_FEATURE_ID,
    weightPricingFeature,
    PERCENT_DISCOUNT_PRICE_FEATURE_ID,
    percentDiscountPriceFeature,
    CART_DISCOUNT_ACTION_ID,
    cartDiscountActionFeature,
    VOID_CART_ACTION_ID,
    voidCartActionFeature,
};

export const BUILTIN_FEATURE_IDS = {
    weightPricing: WEIGHT_PRICING_FEATURE_ID,
    percentDiscountPrice: PERCENT_DISCOUNT_PRICE_FEATURE_ID,
    cartDiscountAction: CART_DISCOUNT_ACTION_ID,
    voidCartAction: VOID_CART_ACTION_ID,
} as const;

export const DEFAULT_SIDE_ACTION_SLOTS: SideActionSlot[] = [
    {
        id: "builtin-action-discount",
        label: "10% Discount",
        ref: formatFeatureRef("action", CART_DISCOUNT_ACTION_ID),
        order: 0,
        variant: "primary",
    },
    {
        id: "builtin-action-void",
        label: "Void Cart",
        ref: formatFeatureRef("action", VOID_CART_ACTION_ID),
        order: 1,
        variant: "danger",
    },
];

export function registerBuiltinFeatures(registry: FeatureRegistry = featureRegistry): void {
    registry.register(weightPricingFeature, { overwrite: true });
    registry.register(percentDiscountPriceFeature, { overwrite: true });
    registry.register(cartDiscountActionFeature, { overwrite: true });
    registry.register(voidCartActionFeature, { overwrite: true });
}

// Auto-register built-in features when module graph loads
registerBuiltinFeatures();
