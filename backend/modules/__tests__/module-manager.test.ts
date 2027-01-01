import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestAuthStore } from "../../auth/store.ts";
import {
    FeatureDisabledError,
    FeatureNotFoundError,
    FeatureRegistry,
    FeatureInstanceStore,
    dispatchFeature,
    formatFeatureRef,
    resolveItemPrice,
} from "../../features/index.ts";
import {
    BUILTIN_MODULE_IDS,
    ModuleConflictError,
    ModuleManager,
    ModuleValidationError,
} from "../index.ts";

describe("Backend Module Manager (discovery, lifecycle & live settings)", () => {
    let registry: FeatureRegistry;
    let instanceStore: FeatureInstanceStore;
    let manager: ModuleManager;

    beforeEach(async () => {
        resetTestAuthStore();
        registry = new FeatureRegistry();
        instanceStore = new FeatureInstanceStore(registry);
        manager = new ModuleManager({ registry, instanceStore });
        await manager.initialize();
    });

    test("discovers built-ins (installed) and external spartan_modules (available), skipping __template__", async () => {
        const modules = await manager.listModules();
        const ids = modules.map((m) => m.id);

        expect(ids).toContain(BUILTIN_MODULE_IDS.weightPricing);
        expect(ids).toContain(BUILTIN_MODULE_IDS.percentDiscountPrice);
        expect(ids).toContain(BUILTIN_MODULE_IDS.cartDiscount);
        expect(ids).toContain(BUILTIN_MODULE_IDS.voidCart);
        expect(ids).toContain("spartan.flat-cart-discount");
        expect(ids).toContain("spartan.bulk-tier-pricing");
        expect(ids.some((id) => id.includes("template"))).toBe(false);

        const weightMod = await manager.getModule(BUILTIN_MODULE_IDS.weightPricing);
        expect(weightMod.installed).toBe(true);
        expect(weightMod.enabled).toBe(true);
        expect(weightMod.settingsJsonSchema).toHaveProperty("properties");

        const flatMod = await manager.getModule("spartan.flat-cart-discount");
        expect(flatMod.source).toBe("spartan_module");
        expect(flatMod.installed).toBe(false);
        expect(flatMod.enabled).toBe(false);
        expect(flatMod.features.length).toBe(1);
        expect(flatMod.settingsJsonSchema).toHaveProperty("properties.amountDollars");
        expect(registry.has(flatMod.features[0]!.id)).toBe(false);
    });

    test("installs an external spartan_module, updates live settings, and resets to defaults", async () => {
        const installed = await manager.installModule(
            "spartan.bulk-tier-pricing",
            {
                enabled: true,
                settings: { basePrice: 20, bulkThreshold: 4, bulkDiscountPercent: 25 },
            },
            "admin-1"
        );
        expect(installed.installed).toBe(true);
        expect(installed.enabled).toBe(true);
        expect(installed.settings).toEqual({
            basePrice: 20,
            bulkThreshold: 4,
            bulkDiscountPercent: 25,
        });

        const featureId = installed.features[0]!.id;
        const ref = formatFeatureRef("price", featureId);

        // Quantity 4 meets threshold -> 25% off $20 = $15 ea -> $60 total
        const bulkRes = await resolveItemPrice(
            ref,
            { quantity: 4 },
            { registry, instanceStore, skipAuthCheck: true }
        );
        expect(bulkRes.unitPrice).toBe(15);
        expect(bulkRes.totalPrice).toBe(60);

        // Update module settings live -> 50% off $10 when qty >= 3
        await manager.updateModuleSettings(
            "spartan.bulk-tier-pricing",
            { basePrice: 10, bulkThreshold: 3, bulkDiscountPercent: 50 },
            "admin-1"
        );

        const updatedRes = await resolveItemPrice(
            ref,
            { quantity: 3 },
            { registry, instanceStore, skipAuthCheck: true }
        );
        expect(updatedRes.unitPrice).toBe(5);
        expect(updatedRes.totalPrice).toBe(15);

        // Invalid settings are rejected by Zod
        await expect(
            manager.updateModuleSettings("spartan.bulk-tier-pricing", {
                basePrice: -5,
                bulkThreshold: 1,
                bulkDiscountPercent: 200,
            })
        ).rejects.toBeInstanceOf(ModuleValidationError);

        // Reset restores defaults ($10, threshold 5, 15% off)
        const reset = await manager.resetModuleSettings("spartan.bulk-tier-pricing", "admin-1");
        expect(reset.settings).toEqual({
            basePrice: 10,
            bulkThreshold: 5,
            bulkDiscountPercent: 15,
        });
    });

    test("disabling a module blocks execution and hides it from default POS manifests", async () => {
        const weightMod = await manager.getModule(BUILTIN_MODULE_IDS.weightPricing);
        const featureId = weightMod.features[0]!.id;

        const inst = await instanceStore.create({
            featureId,
            name: "Bananas ($0.79/lb)",
            config: { ratePerUnit: 0.79, unit: "lb" },
        });

        await manager.setModuleEnabled(BUILTIN_MODULE_IDS.weightPricing, false, "admin-1");

        // Default POS manifests exclude disabled features
        const posManifests = registry.listPublicManifests();
        expect(posManifests.some((m) => m.id === featureId)).toBe(false);

        // Both Tier-1 (instance) and Tier-2 (direct) dispatch throw FeatureDisabledError
        await expect(
            dispatchFeature(inst.ref, "price", { quantity: 1, input: { weight: 2 } }, {
                registry,
                instanceStore,
                skipAuthCheck: true,
            })
        ).rejects.toBeInstanceOf(FeatureDisabledError);

        await expect(
            dispatchFeature(
                formatFeatureRef("price", featureId),
                "price",
                { quantity: 1, input: { weight: 2 } },
                { registry, instanceStore, skipAuthCheck: true }
            )
        ).rejects.toBeInstanceOf(FeatureDisabledError);

        // Re-enabling restores dispatch
        await manager.setModuleEnabled(BUILTIN_MODULE_IDS.weightPricing, true, "admin-1");
        const ok = await dispatchFeature(
            inst.ref,
            "price",
            { quantity: 1, input: { weight: 2 } },
            { registry, instanceStore, skipAuthCheck: true }
        );
        expect(ok.result.totalPrice).toBe(1.58);
    });

    test("uninstalling guards dependent instances and supports force + deleteInstances", async () => {
        const flatMod = await manager.installModule("spartan.flat-cart-discount", {}, "admin-1");
        const featureId = flatMod.features[0]!.id;

        const inst = await instanceStore.create({
            featureId,
            name: "$10 VIP Coupon",
            config: { amountDollars: 10, minSubtotal: 50, label: "$10 VIP" },
        });

        // Without force -> 409 conflict
        await expect(
            manager.uninstallModule("spartan.flat-cart-discount", {}, "admin-1")
        ).rejects.toBeInstanceOf(ModuleConflictError);

        // With force + deleteInstances -> succeeds, unregisters feature, deletes instance
        const uninstalled = await manager.uninstallModule(
            "spartan.flat-cart-discount",
            { force: true, deleteInstances: true },
            "admin-1"
        );
        expect(uninstalled.installed).toBe(false);
        expect(uninstalled.instanceCount).toBe(0);
        expect(registry.has(featureId)).toBe(false);
        expect(await instanceStore.getById(inst.id)).toBeNull();

        await expect(
            dispatchFeature(
                formatFeatureRef("action", featureId),
                "action",
                { cart: [] },
                { registry, instanceStore, skipAuthCheck: true }
            )
        ).rejects.toBeInstanceOf(FeatureNotFoundError);
    });
});
