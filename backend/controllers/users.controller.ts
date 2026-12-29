import { z } from "zod";
import { Controller, Get, Post } from "../decorator.ts";
import { signJWT } from "../auth/jwt.ts";
import { verifyPassword, verifyPasswordDummy, hashPassword, validatePasswordStrength } from "../auth/password.ts";
import { revokeToken } from "../auth/revocation.ts";
import {
    checkLoginRateLimit,
    extractClientIp,
    recordFailedLoginAttempt,
    resetLoginRateLimit,
} from "../auth/rate-limit.ts";
import { authenticateToken, getRequestAuth } from "../auth/middleware.ts";
import { evaluatePermission } from "../auth/permissions.ts";
import { User } from "../model/users.model.ts";
import { BaseController } from "./primitives/base.controller.ts";

const loginSchema = z.object({
    username: z.string().trim().min(1, "Username is required").max(128),
    password: z.string().min(1, "Password is required").max(128),
});

const changePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(8).max(128),
});

const revokeAllSchema = z.object({
    userId: z.string().min(1).optional(),
});

@Controller("/users")
export class UserController extends BaseController {
    constructor() {
        super({ topic: "users" });
    }

    @Get("/test", { authenticated: true })
    async getTest(req: Request): Promise<Response> {
        const auth = getRequestAuth(req);
        return Response.json({ success: true, user: auth?.user ?? null }, { status: 200 });
    }

    @Get("/auth/me", { authenticated: true })
    async getCurrentUser(req: Request): Promise<Response> {
        const auth = getRequestAuth(req);
        if (!auth) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
        }
        return Response.json(
            {
                user: auth.user,
                effectivePermissions: auth.effectivePermissions,
            },
            { status: 200 }
        );
    }

    @Get("/", "users:read")
    async getAllUsers(_req: Request): Promise<Response> {
        const users = await User.getAll();
        return Response.json(
            { users: users.map((u) => u.toPublicJSON()) },
            { status: 200 }
        );
    }

    @Get("/:id", "users:read")
    async getUserById(_req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing user ID" }, { status: 400 });
        }
        const user = await User.getById(id);
        if (!user) {
            return Response.json({ error: "User not found" }, { status: 404 });
        }
        return Response.json({ user: user.toPublicJSON() }, { status: 200 });
    }

    /**
     * Authenticates a user with username + password and issues a signed, short-lived JWT.
     * Permissions are NEVER taken from the request body (server-side RBAC is the sole authority).
     */
    @Post("/auth/token", { public: true })
    async generateToken(req: Request): Promise<Response> {
        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = loginSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Username and password are required" },
                    { status: 400 }
                );
            }

            const { username, password } = parsed.data;
            const clientIp = extractClientIp(req);

            const rateStatus = await checkLoginRateLimit(clientIp, username);
            if (!rateStatus.allowed) {
                return Response.json(
                    { error: "Too many failed login attempts. Please try again later." },
                    {
                        status: 429,
                        headers: { "Retry-After": String(rateStatus.retryAfterSeconds) },
                    }
                );
            }

            const user = await User.getByUsername(username);
            if (!user || !user.isActive) {
                // Perform dummy scrypt verification to prevent timing-based username enumeration
                await verifyPasswordDummy(password);
                await recordFailedLoginAttempt(clientIp, username);
                void this.kafka([{
                    key: "user.login.failed",
                    value: JSON.stringify({ username, success: false }),
                }]);
                return Response.json(
                    { error: "Invalid username or password" },
                    { status: 401 }
                );
            }

            const validPassword = await verifyPassword(password, user.passwordHash);
            if (!validPassword) {
                await recordFailedLoginAttempt(clientIp, username);
                void this.kafka([{
                    key: "user.login.failed",
                    value: JSON.stringify({ userId: user.id, success: false }),
                }]);
                return Response.json(
                    { error: "Invalid username or password" },
                    { status: 401 }
                );
            }

            await resetLoginRateLimit(clientIp, username);
            const effectivePermissions = await user.getEffectivePermissions();
            const signed = await signJWT({
                sub: user.id,
                username: user.username,
                ver: user.tokenVersion,
            });

            void this.kafka([{
                key: "user.login.succeeded",
                value: JSON.stringify({ userId: user.id, success: true }),
            }]);

            return Response.json(
                {
                    token: signed.token,
                    expiresAt: signed.expiresAt,
                    user: user.toPublicJSON(),
                    effectivePermissions,
                },
                { status: 200 }
            );
        } catch {
            return Response.json({ error: "Invalid login request" }, { status: 400 });
        }
    }

    /**
     * Revokes the current JWT immediately until its natural expiration.
     */
    @Post("/auth/logout", { authenticated: true })
    async logout(req: Request): Promise<Response> {
        const auth = getRequestAuth(req);
        if (!auth) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        await revokeToken(auth.tokenPayload.jti, auth.tokenPayload.exp);

        void this.kafka([{
            key: "user.logout",
            value: JSON.stringify({ userId: auth.user.id }),
        }]);

        return Response.json({ success: true, message: "Logged out successfully" }, { status: 200 });
    }

    /**
     * Invalidates all active sessions for the current user (or another user if caller has `users:write`).
     */
    @Post("/auth/revoke-all", { authenticated: true })
    async revokeAllSessions(req: Request): Promise<Response> {
        const auth = getRequestAuth(req);
        if (!auth) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        const rawBody = await req.json().catch(() => ({}));
        const parsed = revokeAllSchema.safeParse(rawBody);
        if (!parsed.success) {
            return Response.json({ error: "Invalid request payload" }, { status: 400 });
        }

        let targetUser = auth.userRecord;
        if (parsed.data.userId && parsed.data.userId !== auth.user.id) {
            if (!evaluatePermission(auth.effectivePermissions, "users:write")) {
                return Response.json(
                    { error: "Forbidden: Insufficient permissions to revoke another user's sessions" },
                    { status: 403 }
                );
            }
            const found = await User.getById(parsed.data.userId);
            if (!found) {
                return Response.json({ error: "User not found" }, { status: 404 });
            }
            targetUser = found;
        }

        targetUser.tokenVersion += 1;
        targetUser.touchedBy = auth.user.id;
        await targetUser.save();

        return Response.json(
            { success: true, message: "All active sessions revoked", userId: targetUser.id },
            { status: 200 }
        );
    }

    /**
     * Changes the authenticated user's password and rotates their tokenVersion.
     */
    @Post("/auth/change-password", { authenticated: true })
    async changePassword(req: Request): Promise<Response> {
        const auth = getRequestAuth(req);
        if (!auth) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
        }

        const rawBody = await req.json().catch(() => null);
        const parsed = changePasswordSchema.safeParse(rawBody);
        if (!parsed.success) {
            return Response.json(
                { error: "Invalid password change payload", details: parsed.error.issues },
                { status: 400 }
            );
        }

        const { currentPassword, newPassword } = parsed.data;
        const user = auth.userRecord;

        const matchesCurrent = await verifyPassword(currentPassword, user.passwordHash);
        if (!matchesCurrent) {
            return Response.json({ error: "Current password is incorrect" }, { status: 401 });
        }

        const strength = validatePasswordStrength(newPassword);
        if (!strength.valid) {
            return Response.json(
                { error: "New password does not meet security requirements", details: strength.errors },
                { status: 400 }
            );
        }

        user.passwordHash = await hashPassword(newPassword);
        user.tokenVersion += 1;
        user.touchedBy = auth.user.id;
        await user.save();

        // Revoke current token as well
        await revokeToken(auth.tokenPayload.jti, auth.tokenPayload.exp);

        return Response.json(
            { success: true, message: "Password updated. Please sign in again." },
            { status: 200 }
        );
    }

    async verify(token: string): Promise<User | null> {
        const result = await authenticateToken(token);
        return result.ok ? result.auth.userRecord : null;
    }
}
