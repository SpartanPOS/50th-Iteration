import { beforeEach, describe, expect, test } from "bun:test";
import "reflect-metadata";
import { createRequestHandler } from "../../router.ts";
import { UserController } from "../../controllers/users.controller.ts";
import { RbacController } from "../../controllers/rbac.controller.ts";
import { FeatureController } from "../../controllers/features.controller.ts";
import { rbacService } from "../../auth/rbac.service.ts";
import { hashPassword } from "../../auth/password.ts";
import { resetTestAuthStore } from "../../auth/store.ts";
import { User } from "../../model/users.model.ts";
import {
    BUILTIN_FEATURE_IDS,
    FeatureConfigError,
    FeatureDisabledError,
    FeatureKindMismatchError,
    dispatchFeature,
    featureInstanceStore,
    formatFeatureRef,
    registerBuiltinFeatures,
    resolveItemPrice,
    resolveOrValue,
} from "../index.ts";

describe("Feature dispatcher, two-tier instances & RBAC E2E", () => {
    let handleRequest: (req: Request) => Promise<Response>;

    async function getToken(username: string, password: string): Promise<string> {
        const res = await handleRequest(
            new Request("http://localhost:3000/users/auth/token", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": "10.0.0.2",
                },
                body: JSON.stringify({ username, password }),
            })
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { token: string };
        return body.token;
    }

    beforeEach(async () => {
        resetTestAuthStore();
        rbacService.resetInitializationFlag();
        await rbacService.initialize();
        registerBuiltinFeatures();

        const pwHash = await hashPassword("SecurePass123");
        await new User({
            username: "admin",
            email: "admin@example.com",
            roles: ["admin"],
            passwordHash: pwHash,
            isActive: true,
        }).save();
        await new User({
            username: "manager",
            email: "manager@example.com",
            roles: ["manager"],
            passwordHash: pwHash,
            isActive: true,
        }).save();
        await new User({
            username: "cashier",
            email: "cashier@example.com",
            roles: ["cashier"],
            passwordHash: pwHash,
            isActive: true,
        }).save();

        handleRequest = createRequestHandler([
            UserController,
            RbacController,
            FeatureController,
        ]);
    });

    test("reuses one feature UUID across multiple configured Redis instances", async () => {
        const applesInstance = await featureInstanceStore.create({
            featureId: BUILTIN_FEATURE_IDS.weightPricing,
            name: "Apples ($2.49/lb)",
            config: { ratePerUnit: 2.49, unit: "lb" },
        });
        const steakInstance = await featureInstanceStore.create({
            featureId: BUILTIN_FEATURE_IDS.weightPricing,
            name: "Ribeye Steak ($14.99/lb)",
            config: { ratePerUnit: 14.99, unit: "lb" },
        });

        const applesPrice = await resolveItemPrice(applesInstance.ref as `feat:price:${string}`, {
            quantity: 1,
            input: { weight: 2 },
        });
        expect(applesPrice.isFeature).toBe(true);
        expect(applesPrice.unitPrice).toBe(4.98);
        expect(applesPrice.totalPrice).toBe(4.98);

        const steakPrice = await resolveItemPrice(steakInstance.ref as `feat:price:${string}`, {
            quantity: 2,
            input: { weight: 1.5 },
        });
        expect(steakPrice.unitPrice).toBe(22.49);
        expect(steakPrice.totalPrice).toBe(44.98);

        // Named multi-export `#preview` on the same instance UUID
        const previewRef = formatFeatureRef("price", applesInstance.id, "preview");
        const preview = await dispatchFeature(previewRef, "price", { quantity: 1 });
        expect(preview.exportName).toBe("preview");
        expect(preview.result.displayLabel).toBe("$2.49 / lb");
    });

    test("resolveOrValue returns literal values unchanged and rejects kind mismatches", async () => {
        const literal = await resolveOrValue(7.5, "price", { quantity: 1 });
        expect(literal.isFeature).toBe(false);
        expect(literal.value).toBe(7.5);

        const actionRef = formatFeatureRef("action", BUILTIN_FEATURE_IDS.voidCartAction);
        await expect(
            dispatchFeature(actionRef, "price", { quantity: 1 })
        ).rejects.toBeInstanceOf(FeatureKindMismatchError);
    });

    test("rejects invalid instance config and disabled instances", async () => {
        await expect(
            featureInstanceStore.create({
                featureId: BUILTIN_FEATURE_IDS.weightPricing,
                name: "Bad Rate",
                config: { ratePerUnit: -5, unit: "lb" },
            })
        ).rejects.toBeInstanceOf(FeatureConfigError);

        const inst = await featureInstanceStore.create({
            featureId: BUILTIN_FEATURE_IDS.percentDiscountPrice,
            name: "Happy Hour Latte",
            config: { basePrice: 6.0, discountPercent: 25 },
            enabled: false,
        });

        await expect(
            dispatchFeature(inst.ref, "price", { quantity: 1 })
        ).rejects.toBeInstanceOf(FeatureDisabledError);
    });

    test("enforces RBAC on /features endpoints and feature-level permissions on /features/dispatch", async () => {
        const managerToken = await getToken("manager", "SecurePass123");
        const cashierToken = await getToken("cashier", "SecurePass123");

        // Manager creates a 20% off promo price instance
        const createRes = await handleRequest(
            new Request("http://localhost:3000/features/instances", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${managerToken}`,
                },
                body: JSON.stringify({
                    featureId: BUILTIN_FEATURE_IDS.percentDiscountPrice,
                    name: "Happy Hour 20% Off",
                    config: { basePrice: 10, discountPercent: 20 },
                }),
            })
        );
        expect(createRes.status).toBe(201);
        const created = (await createRes.json()) as { ref: string };
        expect(created.ref.startsWith("feat:price:")).toBe(true);

        // Cashier cannot create instances (lacks features:write)
        const cashierCreateRes = await handleRequest(
            new Request("http://localhost:3000/features/instances", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({
                    featureId: BUILTIN_FEATURE_IDS.percentDiscountPrice,
                    name: "Unauthorized Promo",
                    config: { basePrice: 10, discountPercent: 90 },
                }),
            })
        );
        expect(cashierCreateRes.status).toBe(403);

        // Cashier CAN dispatch a price feature (has features:execute)
        const cashierPriceRes = await handleRequest(
            new Request("http://localhost:3000/features/dispatch", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({
                    ref: created.ref,
                    context: { quantity: 3 },
                }),
            })
        );
        expect(cashierPriceRes.status).toBe(200);
        const cashierPriceBody = (await cashierPriceRes.json()) as {
            data: { result: { unitPrice: number; totalPrice: number } };
        };
        expect(cashierPriceBody.data.result.unitPrice).toBe(8);
        expect(cashierPriceBody.data.result.totalPrice).toBe(24);

        // Cashier CANNOT dispatch cart-discount action (requires tx:discount)
        const discountRef = formatFeatureRef("action", BUILTIN_FEATURE_IDS.cartDiscountAction);
        const cashierDiscountRes = await handleRequest(
            new Request("http://localhost:3000/features/dispatch", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({
                    ref: discountRef,
                    context: {
                        cart: [{ itemId: "1", quantity: 1, unitPrice: 50 }],
                    },
                }),
            })
        );
        expect(cashierDiscountRes.status).toBe(403);

        // Manager CAN dispatch cart-discount action (has tx:discount)
        const managerDiscountRes = await handleRequest(
            new Request("http://localhost:3000/features/dispatch", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${managerToken}`,
                },
                body: JSON.stringify({
                    ref: discountRef,
                    context: {
                        cart: [{ itemId: "1", quantity: 1, unitPrice: 50 }],
                    },
                }),
            })
        );
        expect(managerDiscountRes.status).toBe(200);
        const managerDiscountBody = (await managerDiscountRes.json()) as {
            data: { result: { cartPatch: { discountAmount: number; discountPercent: number } } };
        };
        expect(managerDiscountBody.data.result.cartPatch.discountPercent).toBe(10);
        expect(managerDiscountBody.data.result.cartPatch.discountAmount).toBe(5);
    });
});
