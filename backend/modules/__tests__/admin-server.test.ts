import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "fs/promises";
import os from "os";
import path from "path";
import "reflect-metadata";
import { createAdminRequestHandler } from "../../admin-server.ts";
import { hashPassword } from "../../auth/password.ts";
import { rbacService } from "../../auth/rbac.service.ts";
import { resetTestAuthStore } from "../../auth/store.ts";
import posControllers from "../../controllers/index.ts";
import { User } from "../../model/users.model.ts";
import { createRequestHandler } from "../../router.ts";
import { moduleManager } from "../index.ts";

describe("Isolated Admin Server & /api/modules RBAC + Security", () => {
    let tempDistDir: string;
    let adminHandler: (req: Request) => Promise<Response>;
    let posHandler: (req: Request) => Promise<Response>;

    async function loginOnAdmin(username: string, password: string): Promise<string> {
        const res = await adminHandler(
            new Request("http://127.0.0.1:3001/api/users/auth/token", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": "127.0.0.1",
                },
                body: JSON.stringify({ username, password }),
            })
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { token: string };
        return body.token;
    }

    beforeAll(async () => {
        tempDistDir = await mkdtemp(path.join(os.tmpdir(), "spartan-admin-dist-"));
        await mkdir(path.join(tempDistDir, "assets"), { recursive: true });
        await writeFile(
            path.join(tempDistDir, "index.html"),
            "<!doctype html><html><body>Admin SPA</body></html>"
        );
        await writeFile(
            path.join(tempDistDir, "assets", "app.js"),
            "console.log('admin');"
        );
    });

    afterAll(async () => {
        await rm(tempDistDir, { recursive: true, force: true });
    });

    beforeEach(async () => {
        resetTestAuthStore();
        rbacService.resetInitializationFlag();
        await rbacService.initialize();
        moduleManager.reset();
        await moduleManager.initialize();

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

        adminHandler = createAdminRequestHandler({ staticDir: tempDistDir });
        posHandler = createRequestHandler(posControllers);
    });

    test("POS API port does not expose /modules routes", async () => {
        const res = await posHandler(new Request("http://localhost:3000/modules"));
        expect(res.status).toBe(404);
    });

    test("enforces strict RBAC: only admin can access /api/modules (manager and cashier denied)", async () => {
        // Unauthenticated -> 401
        const unauth = await adminHandler(new Request("http://127.0.0.1:3001/api/modules"));
        expect(unauth.status).toBe(401);

        const cashierToken = await loginOnAdmin("cashier", "SecurePass123");
        const managerToken = await loginOnAdmin("manager", "SecurePass123");
        const adminToken = await loginOnAdmin("admin", "SecurePass123");

        const cashierRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(cashierRes.status).toBe(403);

        const managerRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules", {
                headers: { Authorization: `Bearer ${managerToken}` },
            })
        );
        expect(managerRes.status).toBe(403);

        const adminRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules", {
                headers: { Authorization: `Bearer ${adminToken}` },
            })
        );
        expect(adminRes.status).toBe(200);
        const body = (await adminRes.json()) as {
            success: boolean;
            data: Array<{ id: string }>;
            stats: { total: number; installed: number; available: number };
        };
        expect(body.success).toBe(true);
        expect(body.stats.total).toBeGreaterThanOrEqual(6);
        expect(body.stats.available).toBeGreaterThanOrEqual(2);
    });

    test("admin can install, configure, toggle, rescan, and uninstall modules via HTTP", async () => {
        const adminToken = await loginOnAdmin("admin", "SecurePass123");
        const auth = {
            Authorization: `Bearer ${adminToken}`,
            "Content-Type": "application/json",
        };

        // Install external module
        const installRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules/spartan.flat-cart-discount/install", {
                method: "POST",
                headers: auth,
                body: JSON.stringify({
                    settings: { amountDollars: 7.5, minSubtotal: 30, label: "$7.50 Off" },
                }),
            })
        );
        expect(installRes.status).toBe(200);
        const installed = (await installRes.json()) as { data: { installed: boolean; enabled: boolean; settings: Record<string, unknown> } };
        expect(installed.data.installed).toBe(true);
        expect(installed.data.enabled).toBe(true);
        expect(installed.data.settings.amountDollars).toBe(7.5);

        // Update module settings
        const settingsRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules/spartan.flat-cart-discount/settings", {
                method: "PUT",
                headers: auth,
                body: JSON.stringify({
                    settings: { amountDollars: 12, minSubtotal: 50, label: "$12 Off" },
                }),
            })
        );
        expect(settingsRes.status).toBe(200);

        // Disable then uninstall
        const disableRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules/spartan.flat-cart-discount/enabled", {
                method: "PUT",
                headers: auth,
                body: JSON.stringify({ enabled: false }),
            })
        );
        expect(disableRes.status).toBe(200);
        expect(((await disableRes.json()) as { data: { enabled: boolean } }).data.enabled).toBe(false);

        const uninstallRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/modules/spartan.flat-cart-discount/uninstall", {
                method: "POST",
                headers: auth,
                body: JSON.stringify({}),
            })
        );
        expect(uninstallRes.status).toBe(200);
        expect(((await uninstallRes.json()) as { data: { installed: boolean } }).data.installed).toBe(false);
    });

    test("isolates CORS from POS origin, applies strict CSP, serves SPA, and blocks path traversal", async () => {
        // POS web origin (5173) must NOT be granted CORS on admin server
        const posOriginRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/health", {
                headers: { Origin: "http://localhost:5173" },
            })
        );
        expect(posOriginRes.status).toBe(200);
        expect(posOriginRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
        expect(posOriginRes.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
        expect(posOriginRes.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
        expect(posOriginRes.headers.get("Cache-Control")).toBe("no-store");

        // Admin Vite dev origin (127.0.0.1:5174) IS allowed
        const adminDevOriginRes = await adminHandler(
            new Request("http://127.0.0.1:3001/api/health", {
                headers: { Origin: "http://127.0.0.1:5174" },
            })
        );
        expect(adminDevOriginRes.headers.get("Access-Control-Allow-Origin")).toBe(
            "http://127.0.0.1:5174"
        );

        // Static SPA & hashed asset serving
        const indexRes = await adminHandler(new Request("http://127.0.0.1:3001/"));
        expect(indexRes.status).toBe(200);
        expect(await indexRes.text()).toContain("Admin SPA");

        const assetRes = await adminHandler(new Request("http://127.0.0.1:3001/assets/app.js"));
        expect(assetRes.status).toBe(200);
        expect(assetRes.headers.get("Cache-Control")).toContain("immutable");

        const missingAssetRes = await adminHandler(
            new Request("http://127.0.0.1:3001/assets/missing.js")
        );
        expect(missingAssetRes.status).toBe(404);

        // Directory traversal attempts must never escape staticDir
        const normalizedTraversalRes = await adminHandler(
            new Request("http://127.0.0.1:3001/%2e%2e/package.json")
        );
        expect([403, 404]).toContain(normalizedTraversalRes.status);

        const encodedBackslashRes = await adminHandler(
            new Request("http://127.0.0.1:3001/assets/foo%5c..%5cpackage.json")
        );
        expect(encodedBackslashRes.status).toBe(403);

        // Verify the real built admin/dist production bundle is served cleanly
        const prodAdminHandler = createAdminRequestHandler();
        const prodIndexRes = await prodAdminHandler(new Request("http://127.0.0.1:3001/"));
        expect(prodIndexRes.status).toBe(200);
        const prodHtml = await prodIndexRes.text();
        expect(prodHtml).toContain("SpartanPOS — Backend Module Manager");
        expect(prodHtml).toContain("/assets/");
    });
});
