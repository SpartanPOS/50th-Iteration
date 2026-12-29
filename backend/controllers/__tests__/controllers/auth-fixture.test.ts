import { hashPassword } from "../../../auth/password.ts";
import { rbacService } from "../../../auth/rbac.service.ts";
import { resetTestAuthStore } from "../../../auth/store.ts";
import { User } from "../../../model/users.model.ts";
import { UserController } from "../../users.controller.ts";

let authTokensPromise: Promise<{ adminToken: string; cashierToken: string }> | null = null;

async function seedUsers(): Promise<void> {
    resetTestAuthStore();
    rbacService.resetInitializationFlag();
    await rbacService.initialize();

    const passwordHash = await hashPassword("HashedPass123");

    const admin = new User({
        id: "user-admin-1",
        username: "admin",
        email: "admin@example.com",
        roles: ["admin"],
        passwordHash,
        isActive: true,
    });

    const cashier = new User({
        id: "user-cashier-2",
        username: "cashier",
        email: "cashier@example.com",
        roles: ["cashier"],
        passwordHash,
        isActive: true,
    });

    await admin.save();
    await cashier.save();
}

async function login(username: string, password: string): Promise<string> {
    const controller = new UserController();
    const req = new Request("http://localhost/users/auth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
    });

    const res = await controller.generateToken(req);
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`Failed to generate token for ${username}: ${res.status} ${body}`);
    }

    const body = (await res.json()) as { token?: string };
    if (!body.token) {
        throw new Error(`Token missing from login response for ${username}`);
    }

    return body.token;
}

export function getAuthTokens(): Promise<{ adminToken: string; cashierToken: string }> {
    if (!authTokensPromise) {
        authTokensPromise = (async () => {
            await seedUsers();
            const [adminToken, cashierToken] = await Promise.all([
                login("admin", "HashedPass123"),
                login("cashier", "HashedPass123"),
            ]);
            return { adminToken, cashierToken };
        })();
    }

    return authTokensPromise;
}
