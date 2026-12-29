import { describe, expect, test, beforeEach } from "bun:test";
import "reflect-metadata";
import { createRequestHandler } from "../../router.ts";
import { UserController } from "../../controllers/users.controller.ts";
import { RbacController } from "../../controllers/rbac.controller.ts";
import { AdminController } from "../../controllers/config.controller.ts";
import { rbacService } from "../rbac.service.ts";
import { hashPassword } from "../password.ts";
import { resetTestAuthStore } from "../store.ts";
import { authorizeWebSocket } from "../middleware.ts";
import { User } from "../../model/users.model.ts";

describe("End-to-End Authentication & Configurable Namespace RBAC", () => {
    let handleRequest: (req: Request) => Promise<Response>;
    let adminUser: User;
    let managerUser: User;
    let cashierUser: User;

    async function loginAs(username: string, password: string, ip = "10.0.0.1"): Promise<Response> {
        return handleRequest(
            new Request("http://localhost:3000/users/auth/token", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Forwarded-For": ip,
                },
                body: JSON.stringify({ username, password }),
            })
        );
    }

    async function getToken(username: string, password: string): Promise<string> {
        const res = await loginAs(username, password);
        expect(res.status).toBe(200);
        const body = (await res.json()) as { token: string };
        return body.token;
    }

    beforeEach(async () => {
        resetTestAuthStore();
        rbacService.resetInitializationFlag();
        await rbacService.initialize();

        const pwHash = await hashPassword("SecurePass123");

        adminUser = new User({
            username: "admin",
            email: "admin@example.com",
            roles: ["admin"],
            passwordHash: pwHash,
            isActive: true,
        });
        managerUser = new User({
            username: "manager",
            email: "manager@example.com",
            roles: ["manager"],
            passwordHash: pwHash,
            isActive: true,
        });
        cashierUser = new User({
            username: "cashier",
            email: "cashier@example.com",
            roles: ["cashier"],
            passwordHash: pwHash,
            isActive: true,
        });

        await adminUser.save();
        await managerUser.save();
        await cashierUser.save();

        handleRequest = createRequestHandler([UserController, RbacController, AdminController]);
    });

    test("blocks unauthenticated access to protected routes and includes security headers", async () => {
        const res = await handleRequest(new Request("http://localhost:3000/users/"));
        expect(res.status).toBe(401);
        expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(res.headers.get("X-Frame-Options")).toBe("DENY");

        const addUserUnauth = await handleRequest(
            new Request("http://localhost:3000/admin/user/add", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: "hacker", password: "SecurePass123", roles: ["admin"] }),
            })
        );
        expect(addUserUnauth.status).toBe(401);
    });

    test("never leaks passwordHash in login, /users, or /admin/user/add responses", async () => {
        const adminToken = await getToken("admin", "SecurePass123");

        const usersRes = await handleRequest(
            new Request("http://localhost:3000/users/", {
                headers: { Authorization: `Bearer ${adminToken}` },
            })
        );
        expect(usersRes.status).toBe(200);
        const usersBody = await usersRes.text();
        expect(usersBody).not.toContain("passwordHash");
        expect(usersBody).not.toContain("scrypt$");

        const createRes = await handleRequest(
            new Request("http://localhost:3000/admin/user/add", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                    username: "newclerk",
                    email: "clerk@example.com",
                    password: "ClerkPass123",
                }),
            })
        );
        expect(createRes.status).toBe(201);
        const createdJson = (await createRes.json()) as { data: Record<string, unknown> };
        expect(createdJson.data.roles).toEqual(["cashier"]); // least-privilege default
        expect(createdJson.data.passwordHash).toBeUndefined();
    });

    test("enforces namespace RBAC permissions and ignores client-supplied auth_level", async () => {
        // Attempt legacy privilege escalation by passing auth_level: 999 in login body
        const cashierLogin = await handleRequest(
            new Request("http://localhost:3000/users/auth/token", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: "cashier", password: "SecurePass123", auth_level: 999 }),
            })
        );
        expect(cashierLogin.status).toBe(200);
        const { token: cashierToken } = (await cashierLogin.json()) as { token: string };

        // Cashier can access /users/test (authenticated only)
        const testRes = await handleRequest(
            new Request("http://localhost:3000/users/test", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(testRes.status).toBe(200);

        // Cashier is FORBIDDEN from listing users (`users:read`) and RBAC config (`rbac:roles:read`)
        const listUsersRes = await handleRequest(
            new Request("http://localhost:3000/users/", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(listUsersRes.status).toBe(403);

        const listRolesRes = await handleRequest(
            new Request("http://localhost:3000/rbac/roles", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(listRolesRes.status).toBe(403);

        // Manager has `users:read` (via role) so can list users, but lacks `users:write`
        const managerToken = await getToken("manager", "SecurePass123");
        const managerUsersRes = await handleRequest(
            new Request("http://localhost:3000/users/", {
                headers: { Authorization: `Bearer ${managerToken}` },
            })
        );
        expect(managerUsersRes.status).toBe(200);

        const managerAddUserRes = await handleRequest(
            new Request("http://localhost:3000/admin/user/add", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${managerToken}`,
                },
                body: JSON.stringify({ username: "someone", password: "SecurePass123" }),
            })
        );
        expect(managerAddUserRes.status).toBe(403);
    });

    test("admin can configure custom namespaces, custom roles, and apply live changes to active sessions", async () => {
        const adminToken = await getToken("admin", "SecurePass123");
        const cashierToken = await getToken("cashier", "SecurePass123");

        // 1. Admin creates a custom hierarchical namespace `reports:sales`
        const nsRes = await handleRequest(
            new Request("http://localhost:3000/rbac/namespaces", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                    name: "reports:sales",
                    description: "Sales analytics reports",
                    actions: ["read", "export"],
                }),
            })
        );
        expect(nsRes.status).toBe(201);

        // 2. Admin creates a custom role `analyst` using that namespace + inheriting `cashier`, with an explicit deny on `tx:process`
        const roleRes = await handleRequest(
            new Request("http://localhost:3000/rbac/roles", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                    name: "analyst",
                    description: "Sales analyst with read-only reporting",
                    permissions: ["reports:sales:read", "users:read"],
                    deniedPermissions: ["tx:process"],
                    inherits: ["cashier"],
                }),
            })
        );
        expect(roleRes.status).toBe(201);

        // 3. Before assignment, cashier cannot access GET /users/
        const beforeRes = await handleRequest(
            new Request("http://localhost:3000/users/", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(beforeRes.status).toBe(403);

        // 4. Admin assigns `analyst` role to cashier
        const assignRes = await handleRequest(
            new Request(`http://localhost:3000/rbac/users/${cashierUser.id}/roles`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({ roles: ["analyst"] }),
            })
        );
        expect(assignRes.status).toBe(200);

        // 5. LIVE RBAC: cashier's EXISTING token immediately gains `users:read`!
        const afterRes = await handleRequest(
            new Request("http://localhost:3000/users/", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(afterRes.status).toBe(200);

        // 6. Verify dry-run permission check confirms `reports:sales:read` allowed, `reports:sales:export` denied, `tx:process` explicitly denied
        const checkAllowed = await handleRequest(
            new Request("http://localhost:3000/rbac/check", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({ permission: "reports:sales:read" }),
            })
        );
        expect((await checkAllowed.json() as { allowed: boolean }).allowed).toBe(true);

        const checkDeniedOverride = await handleRequest(
            new Request("http://localhost:3000/rbac/check", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${cashierToken}`,
                },
                body: JSON.stringify({ permission: "tx:process" }),
            })
        );
        expect((await checkDeniedOverride.json() as { allowed: boolean }).allowed).toBe(false);

        // 7. Admin dynamically revokes `users:read` from `analyst` role -> cashier's existing token is immediately blocked again!
        const updateRoleRes = await handleRequest(
            new Request("http://localhost:3000/rbac/roles/analyst", {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({ permissions: ["reports:sales:read"] }),
            })
        );
        expect(updateRoleRes.status).toBe(200);

        const afterRevokeRes = await handleRequest(
            new Request("http://localhost:3000/users/", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(afterRevokeRes.status).toBe(403);
    });

    test("blocks privilege escalation and anti-lockout violations", async () => {
        const adminToken = await getToken("admin", "SecurePass123");

        // Give manager `rbac:roles:write` and `rbac:users:assign` ONLY (not `*` or `users:write`)
        await handleRequest(
            new Request(`http://localhost:3000/rbac/users/${managerUser.id}/permissions`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                    directPermissions: ["rbac:roles:write", "rbac:users:assign"],
                    deniedPermissions: [],
                }),
            })
        );

        const managerToken = await getToken("manager", "SecurePass123");

        // Manager tries to create a role with `*` -> MUST be blocked (403 privilege escalation)
        const escalateRoleRes = await handleRequest(
            new Request("http://localhost:3000/rbac/roles", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${managerToken}`,
                },
                body: JSON.stringify({
                    name: "sneaky_super",
                    permissions: ["*"],
                }),
            })
        );
        expect(escalateRoleRes.status).toBe(403);

        // Manager tries to assign `admin` role to cashier -> MUST be blocked (403)
        const escalateAssignRes = await handleRequest(
            new Request(`http://localhost:3000/rbac/users/${cashierUser.id}/roles`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${managerToken}`,
                },
                body: JSON.stringify({ roles: ["admin"] }),
            })
        );
        expect(escalateAssignRes.status).toBe(403);

        // Anti-lockout: admin cannot delete `admin` role or remove `admin` role from last active admin
        const deleteAdminRole = await handleRequest(
            new Request("http://localhost:3000/rbac/roles/admin", {
                method: "DELETE",
                headers: { Authorization: `Bearer ${adminToken}` },
            })
        );
        expect(deleteAdminRole.status).toBe(409); // assigned to users (and system role)

        const stripLastAdmin = await handleRequest(
            new Request(`http://localhost:3000/rbac/users/${adminUser.id}/roles`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({ roles: ["cashier"] }),
            })
        );
        expect(stripLastAdmin.status).toBe(400);

        const stripAdminPerms = await handleRequest(
            new Request("http://localhost:3000/rbac/roles/admin", {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({ permissions: ["items:read"] }),
            })
        );
        expect(stripAdminPerms.status).toBe(400);
    });

    test("supports immediate logout revocation, revoke-all tokenVersion rotation, and password change", async () => {
        const token1 = await getToken("cashier", "SecurePass123");
        const token2 = await getToken("cashier", "SecurePass123");

        // Logout revokes token1 only
        const logoutRes = await handleRequest(
            new Request("http://localhost:3000/users/auth/logout", {
                method: "POST",
                headers: { Authorization: `Bearer ${token1}` },
            })
        );
        expect(logoutRes.status).toBe(200);

        const afterLogout1 = await handleRequest(
            new Request("http://localhost:3000/users/test", {
                headers: { Authorization: `Bearer ${token1}` },
            })
        );
        expect(afterLogout1.status).toBe(401);

        // token2 is still valid
        const stillValid2 = await handleRequest(
            new Request("http://localhost:3000/users/test", {
                headers: { Authorization: `Bearer ${token2}` },
            })
        );
        expect(stillValid2.status).toBe(200);

        // Change password rotates tokenVersion and revokes all existing sessions
        const changePwRes = await handleRequest(
            new Request("http://localhost:3000/users/auth/change-password", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token2}`,
                },
                body: JSON.stringify({
                    currentPassword: "SecurePass123",
                    newPassword: "NewStrongPass456",
                }),
            })
        );
        expect(changePwRes.status).toBe(200);

        const afterPwChange = await handleRequest(
            new Request("http://localhost:3000/users/test", {
                headers: { Authorization: `Bearer ${token2}` },
            })
        );
        expect(afterPwChange.status).toBe(401);

        // Old password fails, new password works
        const oldPwLogin = await loginAs("cashier", "SecurePass123");
        expect(oldPwLogin.status).toBe(401);
        const newPwLogin = await loginAs("cashier", "NewStrongPass456");
        expect(newPwLogin.status).toBe(200);
    });

    test("rate-limits repeated failed login attempts", async () => {
        for (let i = 0; i < 10; i++) {
            const res = await loginAs("cashier", "WrongPass123", "203.0.113.5");
            expect(res.status).toBe(401);
        }
        const blocked = await loginAs("cashier", "SecurePass123", "203.0.113.5");
        expect(blocked.status).toBe(429);
        expect(blocked.headers.get("Retry-After")).not.toBeNull();
    });

    test("enforces ws:connect permission on WebSocket upgrades", async () => {
        const unauthWs = await authorizeWebSocket(new Request("http://localhost:3000/"));
        expect(unauthWs.ok).toBe(false);

        const cashierToken = await getToken("cashier", "SecurePass123");
        const allowedWs = await authorizeWebSocket(
            new Request(`http://localhost:3000/?token=${encodeURIComponent(cashierToken)}`)
        );
        expect(allowedWs.ok).toBe(true);

        // Explicitly deny ws:connect for cashier
        const adminToken = await getToken("admin", "SecurePass123");
        await handleRequest(
            new Request(`http://localhost:3000/rbac/users/${cashierUser.id}/permissions`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({
                    directPermissions: [],
                    deniedPermissions: ["ws:connect"],
                }),
            })
        );

        const deniedWs = await authorizeWebSocket(
            new Request("http://localhost:3000/", {
                headers: { Authorization: `Bearer ${cashierToken}` },
            })
        );
        expect(deniedWs.ok).toBe(false);
        if (!deniedWs.ok) {
            expect(deniedWs.response.status).toBe(403);
        }
    });
});
