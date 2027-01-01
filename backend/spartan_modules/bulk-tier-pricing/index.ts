import { z } from "zod";
import type {
    BackendFeatureDefinition,
    PriceContext,
    PriceResult,
} from "../../features/contracts.ts";
import type { SpartanModuleDefinition } from "../../modules/contracts.ts";

export const BULK_TIER_PRICING_FEATURE_ID = "10000000-0000-4000-8000-000000000010";

const bulkTierPricingConfigSchema = z.object({
    basePrice: z
        .number()
        .min(0, "Base price must be non-negative")
        .describe("Standard single-unit price before bulk tier discount"),
    bulkThreshold: z
        .number()
        .int("Threshold must be a whole number")
        .min(2, "Bulk threshold must be at least 2 units")
        .default(5)
        .describe("Minimum item quantity required to unlock bulk pricing"),
    bulkDiscountPercent: z
        .number()
        .min(0)
        .max(100, "Discount percent must be between 0 and 100")
        .default(15)
        .describe("Percentage discount applied when quantity reaches the bulk threshold"),
});

export type BulkTierPricingConfig = z.infer<typeof bulkTierPricingConfigSchema>;

function roundCurrency(value: number): number {
    return Math.round(value * 100) / 100;
}

function calculateBulkTierPrice(
    context: PriceContext,
    config: BulkTierPricingConfig
): PriceResult {
    const quantity = Number.isFinite(context.quantity) && context.quantity > 0 ? context.quantity : 1;
    const isBulk = quantity >= config.bulkThreshold;
    const unitPrice = isBulk
        ? roundCurrency(config.basePrice * ((100 - config.bulkDiscountPercent) / 100))
        : roundCurrency(config.basePrice);
    const totalPrice = roundCurrency(unitPrice * quantity);

    return {
        unitPrice,
        totalPrice,
        displayLabel: isBulk
            ? `$${unitPrice.toFixed(2)} ea (${config.bulkDiscountPercent}% bulk tier)`
            : `$${unitPrice.toFixed(2)} ea (${config.bulkThreshold}+ for ${config.bulkDiscountPercent}% off)`,
        metadata: {
            basePrice: config.basePrice,
            bulkThreshold: config.bulkThreshold,
            bulkDiscountPercent: config.bulkDiscountPercent,
            tierApplied: isBulk,
        },
    };
}

export const bulkTierPricingFeature: BackendFeatureDefinition<"price", BulkTierPricingConfig> = {
    id: BULK_TIER_PRICING_FEATURE_ID,
    slug: "spartan.price.bulk-tier",
    kind: "price",
    name: "Bulk Tier Pricing",
    description: "Automatically discounts item unit price when purchased in bulk quantities.",
    configSchema: bulkTierPricingConfigSchema,
    defaultConfig: {
        basePrice: 10,
        bulkThreshold: 5,
        bulkDiscountPercent: 15,
    },
    uiMeta: {
        requiresInput: false,
        defaultPriceLabel: "Bulk Tier",
    },
    exports: {
        default: calculateBulkTierPrice,
    },
};

export const moduleDefinition: SpartanModuleDefinition<BulkTierPricingConfig> = {
    id: "spartan.bulk-tier-pricing",
    name: "Bulk Tier Pricing",
    version: "1.0.0",
    description:
        "External Spartan module that automatically applies volume discount tiers once cart quantity meets a threshold.",
    source: "spartan_module",
    author: "SpartanPOS Modules",
    tags: ["pricing", "bulk", "wholesale"],
    settingsSchema: bulkTierPricingConfigSchema,
    defaultSettings: {
        basePrice: 10,
        bulkThreshold: 5,
        bulkDiscountPercent: 15,
    },
    features: [bulkTierPricingFeature],
    syncFeatureDefaults: true,
};

export default moduleDefinition;
