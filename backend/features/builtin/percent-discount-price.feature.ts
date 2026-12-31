import { z } from "zod";
import type { BackendFeatureDefinition, PriceContext, PriceResult } from "../contracts.ts";

export const PERCENT_DISCOUNT_PRICE_FEATURE_ID = "10000000-0000-4000-8000-000000000002";

const percentDiscountPriceConfigSchema = z.object({
    basePrice: z.number().min(0, "basePrice must be non-negative"),
    discountPercent: z.number().min(0).max(100, "discountPercent must be between 0 and 100"),
    label: z.string().max(64).optional(),
});

export type PercentDiscountPriceConfig = z.infer<typeof percentDiscountPriceConfigSchema>;

function roundCurrency(value: number): number {
    return Math.round(value * 100) / 100;
}

function calculateDiscountedPrice(
    context: PriceContext,
    config: PercentDiscountPriceConfig
): PriceResult {
    const quantity = Number.isFinite(context.quantity) && context.quantity > 0 ? context.quantity : 1;
    const multiplier = (100 - config.discountPercent) / 100;
    const unitPrice = roundCurrency(config.basePrice * multiplier);
    const totalPrice = roundCurrency(unitPrice * quantity);

    return {
        unitPrice,
        totalPrice,
        displayLabel:
            config.label ??
            `$${unitPrice.toFixed(2)} (${config.discountPercent}% off $${config.basePrice.toFixed(2)})`,
        metadata: {
            basePrice: config.basePrice,
            discountPercent: config.discountPercent,
        },
    };
}

export const percentDiscountPriceFeature: BackendFeatureDefinition<
    "price",
    PercentDiscountPriceConfig
> = {
    id: PERCENT_DISCOUNT_PRICE_FEATURE_ID,
    slug: "pos.price.percent-off",
    kind: "price",
    name: "Percentage Discount Price",
    description: "Server-computed item price applying a configured percentage discount off a base price.",
    configSchema: percentDiscountPriceConfigSchema,
    defaultConfig: {
        basePrice: 0,
        discountPercent: 0,
    },
    uiMeta: {
        requiresInput: false,
        defaultPriceLabel: "Promo Price",
    },
    exports: {
        default: calculateDiscountedPrice,
    },
};
