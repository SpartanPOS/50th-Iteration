import { BUILTIN_FEATURE_IDS, type ActionResult, type ClientFeatureHandler } from "../contracts";

export const cartDiscountUiHandler: ClientFeatureHandler = {
    featureId: BUILTIN_FEATURE_IDS.cartDiscountAction,
    kind: "action",
    onResult(outcome, uiContext) {
        const result = outcome.result as ActionResult;
        if (result.message) {
            uiContext.notify?.(result.message, false);
        }
    },
};
