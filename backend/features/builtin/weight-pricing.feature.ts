import { z } from "zod";
import {
    FeatureError,
    type BackendFeatureDefinition,
    type PriceContext,
    type PriceResult,
} from "../contracts.ts";

export const WEIGHT_PRICING_FEATURE_ID = "10000000-0000-4000-8000-000000000001";

const weightPricingConfigSchema = z.object({
    ratePerUnit: z.number().positive("ratePerUnit must be greater than 0"),
    unit: z.enum(["lb", "oz", "kg"]).default("lb"),
});

export type WeightPricingConfig = z.infer<typeof weightPricingConfigSchema>;

function roundCurrency(value: number): number {
    return Math.round(value * 100) / 100;
}

function calculateWeightPrice(
    context: PriceContext,
    config: WeightPricingConfig
): PriceResult {
    const rawWeight = context.input?.weight;
    const weight = typeof rawWeight === "number" ? rawWeight : Number(rawWeight);

    if (!Number.isFinite(weight) || weight <= 0) {
        throw new FeatureError(
            `Weight pricing requires a positive numeric 'weight' input (${config.unit})`,
            400,
            "MISSING_WEIGHT_INPUT",
            { unit: config.unit }
        );
    }

    const quantity = Number.isFinite(context.quantity) && context.quantity > 0 ? context.quantity : 1;
    const unitPrice = roundCurrency(config.ratePerUnit * weight);
    const totalPrice = roundCurrency(unitPrice * quantity);

    return {
        unitPrice,
        totalPrice,
        displayLabel: `${weight} ${config.unit} @ $${config.ratePerUnit.toFixed(2)}/${config.unit}`,
        metadata: {
            weight,
            unit: config.unit,
            ratePerUnit: config.ratePerUnit,
        },
    };
}

function previewWeightPrice(
    _context: PriceContext,
    config: WeightPricingConfig
): PriceResult {
    return {
        unitPrice: config.ratePerUnit,
        totalPrice: config.ratePerUnit,
        displayLabel: `$${config.ratePerUnit.toFixed(2)} / ${config.unit}`,
        metadata: {
            preview: true,
            unit: config.unit,
            ratePerUnit: config.ratePerUnit,
        },
    };
}

export const weightPricingFeature: BackendFeatureDefinition<"price", WeightPricingConfig> = {
    id: WEIGHT_PRICING_FEATURE_ID,
    slug: "pos.price.weight",
    kind: "price",
    name: "Weight Pricing",
    description: "Computes item price from cashier-entered weight multiplied by rate per unit.",
    configSchema: weightPricingConfigSchema,
    defaultConfig: {
        ratePerUnit: 1,
        unit: "lb",
    },
    uiMeta: {
        requiresInput: true,
        defaultPriceLabel: "By weight",
        inputFields: [
            {
                key: "weight",
                label: "Weight",
                type: "number",
                required: true,
                min: 0.01,
                step: 0.01,
                placeholder: "e.g. 1.25",
            },
        ],
    },
    exports: {
        default: calculateWeightPrice,
        preview: previewWeightPrice,
    },
};
