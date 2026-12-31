import { z } from "zod";
import type { ActionContext, ActionResult, BackendFeatureDefinition } from "../contracts.ts";

export const CART_DISCOUNT_ACTION_ID = "20000000-0000-4000-8000-000000000001";

const cartDiscountConfigSchema = z.object({
    percent: z.number().min(0).max(100, "Discount percent must be between 0 and 100"),
    label: z.string().min(1).max(64).optional(),
    reason: z.string().max(120).optional(),
});

export type CartDiscountConfig = z.infer<typeof cartDiscountConfigSchema>;

function roundCurrency(value: number): number {
    return Math.round(value * 100) / 100;
}

function applyCartDiscount(
    context: ActionContext,
    config: CartDiscountConfig
): ActionResult {
    const subtotal = context.cart.reduce(
        (sum, line) => sum + line.unitPrice * Math.max(1, line.quantity),
        0
    );

    const requestedPercent =
        context.input?.percent !== undefined ? Number(context.input.percent) : config.percent;
    const effectivePercent =
        Number.isFinite(requestedPercent) && requestedPercent >= 0 && requestedPercent <= 100
            ? requestedPercent
            : config.percent;

    const discountAmount = roundCurrency(subtotal * (effectivePercent / 100));
    const discountLabel = config.label ?? `${effectivePercent}% Discount`;

    return {
        ok: true,
        message: `Applied ${discountLabel} (-$${discountAmount.toFixed(2)})`,
        cartPatch: {
            discountPercent: effectivePercent,
            discountAmount,
            discountLabel,
        },
        data: {
            subtotal: roundCurrency(subtotal),
            discountPercent: effectivePercent,
            discountAmount,
            reason: config.reason ?? null,
            appliedBy: context.auth?.user.username ?? "system",
        },
    };
}

export const cartDiscountActionFeature: BackendFeatureDefinition<"action", CartDiscountConfig> = {
    id: CART_DISCOUNT_ACTION_ID,
    slug: "pos.action.cart-discount",
    kind: "action",
    name: "Cart Percentage Discount",
    description: "Applies a permission-checked percentage discount across the active POS cart.",
    configSchema: cartDiscountConfigSchema,
    defaultConfig: {
        percent: 10,
        label: "10% Discount",
    },
    requiredPermissions: ["tx:discount"],
    uiMeta: {
        requiresInput: false,
    },
    exports: {
        default: applyCartDiscount,
    },
};
