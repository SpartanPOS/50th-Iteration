import { z } from "zod";
import {
    FeatureError,
    type ActionContext,
    type ActionResult,
    type BackendFeatureDefinition,
} from "../../features/contracts.ts";
import type { SpartanModuleDefinition } from "../../modules/contracts.ts";

export const FLAT_CART_DISCOUNT_FEATURE_ID = "20000000-0000-4000-8000-000000000010";

const flatCartDiscountConfigSchema = z.object({
    amountDollars: z
        .number()
        .positive("Discount amount must be greater than $0")
        .max(10000, "Discount amount cannot exceed $10,000")
        .describe("Flat dollar amount subtracted from the active cart subtotal"),
    minSubtotal: z
        .number()
        .min(0, "Minimum subtotal cannot be negative")
        .default(0)
        .describe("Minimum cart subtotal required before this discount can be applied"),
    label: z
        .string()
        .min(1)
        .max(64)
        .default("Flat Discount")
        .describe("Label displayed on the receipt and cart summary"),
});

export type FlatCartDiscountConfig = z.infer<typeof flatCartDiscountConfigSchema>;

function roundCurrency(value: number): number {
    return Math.round(value * 100) / 100;
}

function applyFlatCartDiscount(
    context: ActionContext,
    config: FlatCartDiscountConfig
): ActionResult {
    const subtotal = roundCurrency(
        context.cart.reduce(
            (sum, line) => sum + line.unitPrice * Math.max(1, line.quantity),
            0
        )
    );

    if (subtotal < config.minSubtotal) {
        throw new FeatureError(
            `Cart subtotal ($${subtotal.toFixed(2)}) is below minimum required ($${config.minSubtotal.toFixed(2)})`,
            400,
            "MIN_SUBTOTAL_NOT_MET",
            { subtotal, minSubtotal: config.minSubtotal }
        );
    }

    const discountAmount = roundCurrency(Math.min(subtotal, config.amountDollars));
    const discountPercent = subtotal > 0 ? roundCurrency((discountAmount / subtotal) * 100) : 0;

    return {
        ok: true,
        message: `Applied ${config.label} (-$${discountAmount.toFixed(2)})`,
        cartPatch: {
            discountAmount,
            discountPercent,
            discountLabel: config.label,
        },
        data: {
            subtotal,
            discountAmount,
            minSubtotal: config.minSubtotal,
            appliedBy: context.auth?.user.username ?? "system",
        },
    };
}

export const flatCartDiscountFeature: BackendFeatureDefinition<"action", FlatCartDiscountConfig> = {
    id: FLAT_CART_DISCOUNT_FEATURE_ID,
    slug: "spartan.action.flat-cart-discount",
    kind: "action",
    name: "Flat Amount Cart Discount",
    description: "Subtracts a fixed dollar amount from the active cart when minimum subtotal is met.",
    configSchema: flatCartDiscountConfigSchema,
    defaultConfig: {
        amountDollars: 5,
        minSubtotal: 25,
        label: "$5 Off ($25+)",
    },
    requiredPermissions: ["tx:discount"],
    uiMeta: {
        requiresInput: false,
    },
    exports: {
        default: applyFlatCartDiscount,
    },
};

export const moduleDefinition: SpartanModuleDefinition<FlatCartDiscountConfig> = {
    id: "spartan.flat-cart-discount",
    name: "Flat Amount Cart Discount",
    version: "1.0.0",
    description:
        "External Spartan module providing a fixed-dollar cart discount action with configurable minimum spend thresholds.",
    source: "spartan_module",
    author: "SpartanPOS Modules",
    tags: ["action", "discount", "promotions"],
    settingsSchema: flatCartDiscountConfigSchema,
    defaultSettings: {
        amountDollars: 5,
        minSubtotal: 25,
        label: "$5 Off ($25+)",
    },
    features: [flatCartDiscountFeature],
    syncFeatureDefaults: true,
};

export default moduleDefinition;
