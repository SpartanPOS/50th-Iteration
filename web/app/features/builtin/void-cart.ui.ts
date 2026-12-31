import { BUILTIN_FEATURE_IDS, type ActionResult, type ClientFeatureHandler } from "../contracts";

export const voidCartUiHandler: ClientFeatureHandler = {
    featureId: BUILTIN_FEATURE_IDS.voidCartAction,
    kind: "action",
    async collectInput({ manifest, instance, modal }) {
        const requireConfirmation =
            typeof instance?.config?.requireConfirmation === "boolean"
                ? instance.config.requireConfirmation
                : true;

        if (!requireConfirmation) {
            return {};
        }

        const message =
            manifest?.uiMeta?.confirmMessage ?? "Void and clear all items in the current cart?";

        if (modal) {
            const result = await modal.confirmAction({
                title: "Void Active Cart",
                message,
                confirmLabel: "Void Cart",
                danger: true,
                allowReason: true,
                reasonPresets: ["Customer changed mind", "Wrong item", "Test order"],
            });
            if (!result) return null;
            return result.reason ? { reason: result.reason } : {};
        }

        const confirmed = window.confirm(message);
        return confirmed ? {} : null;
    },
    onResult(outcome, uiContext) {
        const result = outcome.result as ActionResult;
        if (result.message) {
            uiContext.notify?.(result.message, false);
        }
    },
};
