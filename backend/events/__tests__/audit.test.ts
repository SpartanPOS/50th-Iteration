import { beforeEach, describe, expect, test } from "bun:test";
import "reflect-metadata";
import { createRequestHandler } from "../../router.ts";
import { UserController } from "../../controllers/users.controller.ts";
import { RbacController } from "../../controllers/rbac.controller.ts";
import { AdminController } from "../../controllers/config.controller.ts";
import { FeatureController } from "../../controllers/features.controller.ts";
import { rbacService } from "../../auth/rbac.service.ts";
import { hashPassword } from "../../auth/password.ts";
import { resetTestAuthStore } from "../../auth/store.ts";
import { User } from "../../model/users.model.ts";
import {
    AUDIT_TOPIC,
    clearRecordedAuditEvents,
    getRecordedAuditEvents,
} from "../audit.ts";
import {
    BUILTIN_FEATURE_IDS,
    formatFeatureRef,
    registerBuiltinFeatures,
} from "../../features/index.ts";

describe("Standard Kafka Audit Trail", () => {
    let handleRequest: (req: Request) => Promise<Response>;

    async function getToken(username: string, password: string): Promise<string> {
        const res = await handleRequest(
            new Request("http://localhost:3000/users/auth/token", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": "10.0.0.5",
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
        clearRecordedAuditEvents();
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
            AdminController,
            FeatureController,
        ]);
    });

    test("publishes standard audit event with actor and action on GET reads without write payload", async () => {
        const cashierToken = await getToken("cashier", "SecurePass123");
        clearRecordedAuditEvents();

        const res = await handleRequest(
            new Request("http://localhost:3000/features?kind=price", {
                method: "GET",
                headers: {
                    Authorization: `Bearer ${cashierToken}`,
                    "X-Forwarded-For": "192.168.1.42",
                    "User-Agent": "POS-Terminal/1.0",
                },
            })
        );
        expect(res.status).toBe(200);

        const records = getRecordedAuditEvents();
        expect(records).toHaveLength(1);
        const record = records[0]!;
        expect(record.topic).toBe(AUDIT_TOPIC);
        expect(record.message.headers?.["x-audit-operation"]).toBe("read");
        expect(record.message.headers?.["x-audit-status"]).toBe("success");

        const { event } = record;
        expect(event.schemaVersion).toBe(1);
        expect(event.source).toBe("http");
        expect(event.actor.authenticated).toBe(true);
        expect(event.actor.username).toBe("cashier");
        expect(event.actor.roles).toEqual(["cashier"]);
        expect(event.actor.ip).toBe("192.168.1.42");
        expect(event.actor.userAgent).toBe("POS-Terminal/1.0");
        expect(event.action.name).toBe("GET /features");
        expect(event.action.operation).toBe("read");
        expect(event.action.controller).toBe("FeatureController");
        expect(event.action.handler).toBe("listFeatures");
        expect(event.action.query).toEqual({ kind: "price" });
        expect(event.payload).toBeUndefined();
        expect(event.outcome.status).toBe("success");
        expect(event.outcome.statusCode).toBe(200);
    });

    test("captures what is being written to the API on write actions and redacts sensitive fields", async () => {
        const adminToken = await getToken("admin", "SecurePass123");
        clearRecordedAuditEvents();

        const createUserRes = await handleRequest(
            new Request("http://localhost:3000/admin/user/add", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                    username: "newstaff",
                    email: "staff@example.com",
                    password: "SuperSecretPassword123",
                    roles: ["cashier"],
                }),
            })
        );
        expect(createUserRes.status).toBe(201);

        const records = getRecordedAuditEvents();
        expect(records).toHaveLength(1);
        const { event, message } = records[0]!;

        expect(event.actor.username).toBe("admin");
        expect(event.actor.roles).toEqual(["admin"]);
        expect(event.action.name).toBe("POST /admin/user/add");
        expect(event.action.operation).toBe("write");
        expect(event.action.controller).toBe("AdminController");
        expect(event.action.handler).toBe("addUser");
        expect(event.payload).toEqual({
            username: "newstaff",
            email: "staff@example.com",
            password: "[REDACTED]",
            roles: ["cashier"],
        });
        expect(String(message.value)).not.toContain("SuperSecretPassword123");
        expect(event.outcome.status).toBe("success");
        expect(event.outcome.statusCode).toBe(201);
    });

    test("audits denied write attempts with authenticated actor identity and attempted write payload", async () => {
        const cashierToken = await getToken("cashier", "SecurePass123");
        clearRecordedAuditEvents();

        const res = await handleRequest(
            new Request("http://localhost:3000/features/instances", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({
                    featureId: BUILTIN_FEATURE_IDS.weightPricing,
                    name: "Unauthorized Weight Rate",
                    config: { ratePerUnit: 0.01, unit: "lb" },
                }),
            })
        );
        expect(res.status).toBe(403);

        const records = getRecordedAuditEvents();
        expect(records).toHaveLength(1);
        const { event } = records[0]!;
        expect(event.actor.authenticated).toBe(true);
        expect(event.actor.username).toBe("cashier");
        expect(event.action.operation).toBe("write");
        expect(event.action.name).toBe("POST /features/instances");
        expect(event.payload).toEqual({
            featureId: BUILTIN_FEATURE_IDS.weightPricing,
            name: "Unauthorized Weight Rate",
            config: { ratePerUnit: 0.01, unit: "lb" },
        });
        expect(event.outcome.status).toBe("denied");
        expect(event.outcome.statusCode).toBe(403);
    });

    test("audits feature dispatch actions with actor, feature metadata, and write payload", async () => {
        const managerToken = await getToken("manager", "SecurePass123");
        clearRecordedAuditEvents();

        const discountRef = formatFeatureRef("action", BUILTIN_FEATURE_IDS.cartDiscountAction);
        const res = await handleRequest(
            new Request("http://localhost:3000/features/dispatch", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${managerToken}`,
                },
                body: JSON.stringify({
                    ref: discountRef,
                    context: {
                        cart: [{ itemId: "item-1", quantity: 2, unitPrice: 15 }],
                    },
                    input: { percent: 15 },
                }),
            })
        );
        expect(res.status).toBe(200);

        const records = getRecordedAuditEvents();
        const featureAudit = records.find((r) => r.event.source === "feature");
        const httpAudit = records.find((r) => r.event.source === "http");

        expect(featureAudit).toBeDefined();
        expect(featureAudit!.event.actor.username).toBe("manager");
        expect(featureAudit!.event.action.operation).toBe("write");
        expect(featureAudit!.event.action.name).toBe("feature.dispatch.pos.action.cart-discount");
        expect(featureAudit!.event.action.feature?.ref).toBe(discountRef);
        expect(featureAudit!.event.payload).toEqual({
            input: { percent: 15 },
            cartCount: 1,
        });
        expect(featureAudit!.event.outcome.status).toBe("success");

        expect(httpAudit).toBeDefined();
        expect(httpAudit!.event.actor.username).toBe("manager");
        expect(httpAudit!.event.action.name).toBe("POST /features/dispatch");
        expect(httpAudit!.event.action.operation).toBe("write");
        expect(httpAudit!.event.payload).toEqual({
            ref: discountRef,
            context: {
                cart: [{ itemId: "item-1", quantity: 2, unitPrice: 15 }],
            },
            input: { percent: 15 },
        });
    });

    test("audits feature-level RBAC denial with authenticated actor identity", async () => {
        const cashierToken = await getToken("cashier", "SecurePass123");
        clearRecordedAuditEvents();

        const discountRef = formatFeatureRef("action", BUILTIN_FEATURE_IDS.cartDiscountAction);
        const res = await handleRequest(
            new Request("http://localhost:3000/features/dispatch", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({
                    ref: discountRef,
                    context: {
                        cart: [{ itemId: "item-1", quantity: 1, unitPrice: 20 }],
                    },
                    input: { percent: 50 },
                }),
            })
        );
        expect(res.status).toBe(403);

        const records = getRecordedAuditEvents();
        const featureAudit = records.find((r) => r.event.source === "feature");
        const httpAudit = records.find((r) => r.event.source === "http");

        expect(featureAudit).toBeDefined();
        expect(featureAudit!.event.actor.username).toBe("cashier");
        expect(featureAudit!.event.outcome.status).toBe("denied");
        expect(featureAudit!.event.outcome.statusCode).toBe(403);
        expect(featureAudit!.event.payload).toEqual({
            input: { percent: 50 },
            cartCount: 1,
        });

        expect(httpAudit).toBeDefined();
        expect(httpAudit!.event.actor.username).toBe("cashier");
        expect(httpAudit!.event.outcome.status).toBe("denied");
        expect(httpAudit!.event.outcome.statusCode).toBe(403);
    });
});
