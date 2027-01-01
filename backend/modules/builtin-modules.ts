import {
    weightPricingFeature,
    percentDiscountPriceFeature,
    cartDiscountActionFeature,
    voidCartActionFeature,
} from "../features/index.ts";
import type { SpartanModuleDefinition } from "./contracts.ts";

export const BUILTIN_MODULE_IDS = {
    weightPricing: "builtin.weight-pricing",
    percentDiscountPrice: "builtin.percent-discount-price",
    cartDiscount: "builtin.cart-discount",
    voidCart: "builtin.void-cart",
} as const;

export const builtinModules: Array<SpartanModuleDefinition<any>> = [
    {
        id: BUILTIN_MODULE_IDS.weightPricing,
        name: "Weight Pricing",
        version: "1.0.0",
        description:
            "Computes item prices dynamically from cashier-entered weight multiplied by a configured rate per unit.",
        source: "builtin",
        author: "SpartanPOS Core",
        tags: ["pricing", "produce", "scale"],
        settingsSchema: weightPricingFeature.configSchema,
        defaultSettings: { ...(weightPricingFeature.defaultConfig ?? { ratePerUnit: 1, unit: "lb" }) },
        features: [weightPricingFeature],
        syncFeatureDefaults: true,
    },
    {
        id: BUILTIN_MODULE_IDS.percentDiscountPrice,
        name: "Percentage Discount Price",
        version: "1.0.0",
        description:
            "Computes promotional item pricing by applying a percentage discount off a configured base price.",
        source: "builtin",
        author: "SpartanPOS Core",
        tags: ["pricing", "promotions", "discount"],
        settingsSchema: percentDiscountPriceFeature.configSchema,
        defaultSettings: {
            ...(percentDiscountPriceFeature.defaultConfig ?? { basePrice: 0, discountPercent: 0 }),
        },
        features: [percentDiscountPriceFeature],
        syncFeatureDefaults: true,
    },
    {
        id: BUILTIN_MODULE_IDS.cartDiscount,
        name: "Cart Percentage Discount",
        version: "1.0.0",
        description:
            "Permission-checked POS side action that applies a configurable percentage discount across the active cart.",
        source: "builtin",
        author: "SpartanPOS Core",
        tags: ["action", "discount", "cart"],
        settingsSchema: cartDiscountActionFeature.configSchema,
        defaultSettings: {
            ...(cartDiscountActionFeature.defaultConfig ?? { percent: 10, label: "10% Discount" }),
        },
        features: [cartDiscountActionFeature],
        syncFeatureDefaults: true,
    },
    {
        id: BUILTIN_MODULE_IDS.voidCart,
        name: "Void / Clear Cart",
        version: "1.0.0",
        description:
            "Audited POS action that clears the current cart with optional operator confirmation and audit reason.",
        source: "builtin",
        author: "SpartanPOS Core",
        tags: ["action", "audit", "cart"],
        settingsSchema: voidCartActionFeature.configSchema,
        defaultSettings: {
            ...(voidCartActionFeature.defaultConfig ?? { requireConfirmation: true }),
        },
        features: [voidCartActionFeature],
        syncFeatureDefaults: true,
    },
];
