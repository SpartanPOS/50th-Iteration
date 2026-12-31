import { BUILTIN_FEATURE_IDS, type ActionResult, type ClientFeatureHandler } from "../contracts";

export const voidCartUiHandler: ClientFeatureHandler = {
    featureId: BUILTIN_FEATURE_IDS.voidCartAction,
    kind: "action",
    async collectInput({ manifest, instance }) {
        const requireConfirmation =
            typeof instance?.config?.requireConfirmation === "boolean"
                ? instance.config.requireConfirmation
                : true;

        if (!requireConfirmation) {
            return {};
        }

        const promptText =
            manifest?.uiMeta?.confirmMessage ?? "Void and clear all items in the current cart?";
        const confirmed = window.confirm(promptText);
        return confirmed ? {} : null;
    },
    onResult(outcome, uiContext) {
        const result = outcome.result as ActionResult;
        if (result.message) {
            uiContext.notify?.(result.message, false);
        }
    },
};
