import { BUILTIN_FEATURE_IDS, type ClientFeatureHandler } from "../contracts";

export const weightPricingUiHandler: ClientFeatureHandler = {
    featureId: BUILTIN_FEATURE_IDS.weightPricing,
    kind: "price",
    async collectInput({ instance, itemName, modal }) {
        const unit = typeof instance?.config?.unit === "string" ? instance.config.unit : "lb";
        const rate =
            typeof instance?.config?.ratePerUnit === "number"
                ? instance.config.ratePerUnit
                : null;

        if (modal) {
            const result = await modal.promptWeight({
                itemName: itemName ?? "Item",
                unit,
                ratePerUnit: rate,
            });
            return result ? { weight: result.weight } : null;
        }

        const rateText = rate !== null ? ` ($${rate.toFixed(2)}/${unit})` : "";
        const raw = window.prompt(
            `Enter weight in ${unit} for ${itemName ?? "item"}${rateText}:`,
            "1.0"
        );
        if (raw === null) return null;
        const weight = Number(raw);
        if (!Number.isFinite(weight) || weight <= 0) return null;
        return { weight };
    },
};
