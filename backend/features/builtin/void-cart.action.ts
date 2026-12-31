import { z } from "zod";
import type { ActionContext, ActionResult, BackendFeatureDefinition } from "../contracts.ts";

export const VOID_CART_ACTION_ID = "20000000-0000-4000-8000-000000000002";

const voidCartConfigSchema = z.object({
    requireConfirmation: z.boolean().default(true),
    reason: z.string().max(120).optional(),
});

export type VoidCartConfig = z.infer<typeof voidCartConfigSchema>;

function executeVoidCart(context: ActionContext, config: VoidCartConfig): ActionResult {
    const voidedItemCount = context.cart.reduce((sum, item) => sum + Math.max(1, item.quantity), 0);
    const reason =
        typeof context.input?.reason === "string" && context.input.reason.trim().length > 0
            ? context.input.reason.trim()
            : config.reason ?? "Operator voided cart";

    return {
        ok: true,
        message: `Voided cart (${voidedItemCount} item${voidedItemCount === 1 ? "" : "s"})`,
        cartPatch: {
            clearCart: true,
        },
        data: {
            voidedItemCount,
            reason,
            voidedBy: context.auth?.user.username ?? "system",
            voidedAt: new Date().toISOString(),
        },
    };
}

export const voidCartActionFeature: BackendFeatureDefinition<"action", VoidCartConfig> = {
    id: VOID_CART_ACTION_ID,
    slug: "pos.action.void-cart",
    kind: "action",
    name: "Void / Clear Cart",
    description: "Audited POS action that clears the current cart.",
    configSchema: voidCartConfigSchema,
    defaultConfig: {
        requireConfirmation: true,
    },
    requiredPermissions: ["tx:void"],
    uiMeta: {
        requiresInput: false,
        confirmMessage: "Void and clear all items in the current cart?",
    },
    exports: {
        default: executeVoidCart,
    },
};
