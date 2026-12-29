import { z } from "zod";
import { Controller, Delete, Get, Post, Put } from "../decorator.ts";
import { BaseController } from "./primitives/base.controller.ts";
import { rbacService, RbacError } from "../auth/rbac.service.ts";
import { getRequestAuth } from "../auth/middleware.ts";
import { evaluatePermission, normalizeIdentifier } from "../auth/permissions.ts";
import { User } from "../model/users.model.ts";

const createNamespaceSchema = z.object({
    name: z.string().min(1).max(128),
    description: z.string().max(500).optional(),
    actions: z.array(z.string().min(1).max(64)).min(1),
});

const updateNamespaceSchema = z.object({
    description: z.string().max(500).optional(),
    actions: z.array(z.string().min(1).max(64)).min(1).optional(),
});

const createRoleSchema = z.object({
    name: z.string().min(2).max(64),
    description: z.string().max(500).optional(),
    permissions: z.array(z.string()).default([]),
    deniedPermissions: z.array(z.string()).default([]),
    inherits: z.array(z.string()).default([]),
});

const updateRoleSchema = z.object({
    description: z.string().max(500).optional(),
    permissions: z.array(z.string()).optional(),
    deniedPermissions: z.array(z.string()).optional(),
    inherits: z.array(z.string()).optional(),
});

const assignRolesSchema = z.object({
    roles: z.array(z.string().min(1)).min(1),
});

const setUserPermissionsSchema = z.object({
    directPermissions: z.array(z.string()).default([]),
    deniedPermissions: z.array(z.string()).default([]),
});

const checkPermissionSchema = z.object({
    userId: z.string().min(1).optional(),
    permission: z.string().min(1),
});

function handleRbacError(err: unknown): Response {
    if (err instanceof RbacError) {
        return Response.json(
            { error: err.message, ...(err.details ? { details: err.details } : {}) },
            { status: err.statusCode }
        );
    }
    if (err instanceof z.ZodError) {
        return Response.json(
            { error: "Validation failed", details: err.issues },
            { status: 400 }
        );
    }
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
}

/**
 * Admin-configurable Namespace RBAC Controller.
 * Allows authorized admins to register permission namespaces, configure roles
 * (with wildcards, explicit denies, and inheritance), assign roles/permissions to users,
 * and audit effective permissions.
 */
@Controller("/rbac")
export class RbacController extends BaseController {
    constructor() {
        super({ topic: "rbac" });
    }

    // ==================== Namespaces ====================

    @Get("/namespaces", "rbac:namespaces:read")
    async listNamespaces(_req: Request): Promise<Response> {
        try {
            const namespaces = await rbacService.listNamespaces();
            return Response.json({ namespaces }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Get("/namespaces/:name", "rbac:namespaces:read")
    async getNamespace(_req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const name = params?.name;
            if (!name) {
                return Response.json({ error: "Missing namespace name" }, { status: 400 });
            }
            const namespace = await rbacService.getNamespace(name);
            if (!namespace) {
                return Response.json({ error: `Namespace '${name}' not found` }, { status: 404 });
            }
            return Response.json({ namespace }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Post("/namespaces", "rbac:namespaces:write")
    async createNamespace(req: Request): Promise<Response> {
        try {
            const auth = getRequestAuth(req);
            const body = createNamespaceSchema.parse(await req.json());
            const namespace = await rbacService.createNamespace(body, auth?.user.id ?? "system");

            void this.kafka([{
                key: "rbac.namespace.created",
                value: JSON.stringify({
                    namespace: namespace.name,
                    actions: namespace.actions,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json({ namespace }, { status: 201 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Put("/namespaces/:name", "rbac:namespaces:write")
    async updateNamespace(req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const name = params?.name;
            if (!name) {
                return Response.json({ error: "Missing namespace name" }, { status: 400 });
            }
            const auth = getRequestAuth(req);
            const body = updateNamespaceSchema.parse(await req.json());
            const namespace = await rbacService.updateNamespace(name, body, auth?.user.id ?? "system");

            void this.kafka([{
                key: "rbac.namespace.updated",
                value: JSON.stringify({
                    namespace: namespace.name,
                    actions: namespace.actions,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json({ namespace }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Delete("/namespaces/:name", "rbac:namespaces:delete")
    async deleteNamespace(req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const name = params?.name;
            if (!name) {
                return Response.json({ error: "Missing namespace name" }, { status: 400 });
            }
            const auth = getRequestAuth(req);
            await rbacService.deleteNamespace(name);

            void this.kafka([{
                key: "rbac.namespace.deleted",
                value: JSON.stringify({
                    namespace: normalizeIdentifier(name),
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json({ deleted: true, name: normalizeIdentifier(name) }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    // ==================== Roles ====================

    @Get("/roles", "rbac:roles:read")
    async listRoles(_req: Request): Promise<Response> {
        try {
            const roles = await rbacService.listRoles();
            const enriched = await Promise.all(
                roles.map(async (role) => ({
                    ...role,
                    effectivePermissions: await rbacService.resolveEffectiveForUser([role.name]),
                }))
            );
            return Response.json({ roles: enriched }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Get("/roles/:name", "rbac:roles:read")
    async getRole(_req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const name = params?.name;
            if (!name) {
                return Response.json({ error: "Missing role name" }, { status: 400 });
            }
            const role = await rbacService.getRole(name);
            if (!role) {
                return Response.json({ error: `Role '${name}' not found` }, { status: 404 });
            }
            const effectivePermissions = await rbacService.resolveEffectiveForUser([role.name]);
            return Response.json({ role: { ...role, effectivePermissions } }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Post("/roles", "rbac:roles:write")
    async createRole(req: Request): Promise<Response> {
        try {
            const auth = getRequestAuth(req);
            const body = createRoleSchema.parse(await req.json());
            const role = await rbacService.createRole(
                body,
                auth?.user.id ?? "system",
                auth?.effectivePermissions
            );

            void this.kafka([{
                key: "rbac.role.created",
                value: JSON.stringify({
                    role: role.name,
                    permissions: role.permissions,
                    deniedPermissions: role.deniedPermissions,
                    inherits: role.inherits,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json({ role }, { status: 201 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Put("/roles/:name", "rbac:roles:write")
    async updateRole(req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const name = params?.name;
            if (!name) {
                return Response.json({ error: "Missing role name" }, { status: 400 });
            }
            const auth = getRequestAuth(req);
            const body = updateRoleSchema.parse(await req.json());
            const role = await rbacService.updateRole(
                name,
                body,
                auth?.user.id ?? "system",
                auth?.effectivePermissions
            );

            void this.kafka([{
                key: "rbac.role.updated",
                value: JSON.stringify({
                    role: role.name,
                    permissions: role.permissions,
                    deniedPermissions: role.deniedPermissions,
                    inherits: role.inherits,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json({ role }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Delete("/roles/:name", "rbac:roles:delete")
    async deleteRole(req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const name = params?.name;
            if (!name) {
                return Response.json({ error: "Missing role name" }, { status: 400 });
            }
            const normalized = normalizeIdentifier(name);
            const auth = getRequestAuth(req);

            // Prevent deleting a role that is still assigned to users
            const users = await User.getAll();
            const assignedUsers = users.filter((u) => u.roles.includes(normalized)).map((u) => u.username);
            if (assignedUsers.length > 0) {
                return Response.json(
                    {
                        error: `Cannot delete role '${normalized}' while assigned to users`,
                        details: { assignedUsers },
                    },
                    { status: 409 }
                );
            }

            await rbacService.deleteRole(normalized);

            void this.kafka([{
                key: "rbac.role.deleted",
                value: JSON.stringify({
                    role: normalized,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json({ deleted: true, name: normalized }, { status: 200 });
        } catch (err) {
            return handleRbacError(err);
        }
    }

    // ==================== User Role & Permission Assignment ====================

    @Get("/users/:id/permissions", "rbac:users:read")
    async getUserPermissions(_req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const userId = params?.id;
            if (!userId) {
                return Response.json({ error: "Missing user ID" }, { status: 400 });
            }
            const user = await User.getById(userId);
            if (!user) {
                return Response.json({ error: "User not found" }, { status: 404 });
            }
            const effectivePermissions = await user.getEffectivePermissions();
            return Response.json(
                {
                    user: user.toPublicJSON(),
                    effectivePermissions,
                },
                { status: 200 }
            );
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Put("/users/:id/roles", "rbac:users:assign")
    async assignUserRoles(req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const userId = params?.id;
            if (!userId) {
                return Response.json({ error: "Missing user ID" }, { status: 400 });
            }
            const auth = getRequestAuth(req);
            const body = assignRolesSchema.parse(await req.json());
            const targetUser = await User.getById(userId);
            if (!targetUser) {
                return Response.json({ error: "User not found" }, { status: 404 });
            }

            const validatedRoles = await rbacService.validateUserRoleAssignment(
                body.roles,
                auth?.effectivePermissions
            );

            // Anti-lockout guard: cannot remove 'admin' role from the last active admin user
            if (targetUser.roles.includes("admin") && !validatedRoles.includes("admin")) {
                const activeAdmins = await User.countActiveAdmins();
                if (activeAdmins <= 1) {
                    return Response.json(
                        { error: "Anti-lockout violation: cannot remove 'admin' role from the last active admin" },
                        { status: 400 }
                    );
                }
            }

            targetUser.roles = validatedRoles;
            targetUser.touchedBy = auth?.user.id ?? "system";
            await targetUser.save();

            const effectivePermissions = await targetUser.getEffectivePermissions();

            void this.kafka([{
                key: "rbac.user.roles.updated",
                value: JSON.stringify({
                    userId: targetUser.id,
                    roles: targetUser.roles,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json(
                {
                    user: targetUser.toPublicJSON(),
                    effectivePermissions,
                },
                { status: 200 }
            );
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Put("/users/:id/permissions", "rbac:users:assign")
    async setUserDirectPermissions(req: Request, params?: Record<string, string>): Promise<Response> {
        try {
            const userId = params?.id;
            if (!userId) {
                return Response.json({ error: "Missing user ID" }, { status: 400 });
            }
            const auth = getRequestAuth(req);
            const body = setUserPermissionsSchema.parse(await req.json());
            const targetUser = await User.getById(userId);
            if (!targetUser) {
                return Response.json({ error: "User not found" }, { status: 404 });
            }

            const validated = await rbacService.validateUserDirectPermissions(
                body.directPermissions,
                body.deniedPermissions,
                auth?.effectivePermissions
            );

            targetUser.directPermissions = validated.directPermissions;
            targetUser.deniedPermissions = validated.deniedPermissions;
            targetUser.touchedBy = auth?.user.id ?? "system";
            await targetUser.save();

            const effectivePermissions = await targetUser.getEffectivePermissions();

            void this.kafka([{
                key: "rbac.user.permissions.updated",
                value: JSON.stringify({
                    userId: targetUser.id,
                    directPermissions: targetUser.directPermissions,
                    deniedPermissions: targetUser.deniedPermissions,
                    actorId: auth?.user.id ?? "system",
                }),
            }]);

            return Response.json(
                {
                    user: targetUser.toPublicJSON(),
                    effectivePermissions,
                },
                { status: 200 }
            );
        } catch (err) {
            return handleRbacError(err);
        }
    }

    @Post("/check", { authenticated: true })
    async checkPermission(req: Request): Promise<Response> {
        try {
            const auth = getRequestAuth(req);
            if (!auth) {
                return Response.json({ error: "Unauthorized" }, { status: 401 });
            }

            const body = checkPermissionSchema.parse(await req.json());

            // Users may check their own permissions; checking another user requires `rbac:users:read`
            if (body.userId && body.userId !== auth.user.id) {
                const canInspectOthers = evaluatePermission(auth.effectivePermissions, "rbac:users:read");
                if (!canInspectOthers) {
                    return Response.json(
                        { error: "Forbidden: Insufficient permissions to inspect other users" },
                        { status: 403 }
                    );
                }
                const target = await User.getById(body.userId);
                if (!target) {
                    return Response.json({ error: "User not found" }, { status: 404 });
                }
                const targetEffective = await target.getEffectivePermissions();
                return Response.json({
                    userId: target.id,
                    permission: body.permission,
                    allowed: target.isActive && evaluatePermission(targetEffective, body.permission),
                });
            }

            return Response.json({
                userId: auth.user.id,
                permission: body.permission,
                allowed: evaluatePermission(auth.effectivePermissions, body.permission),
            });
        } catch (err) {
            return handleRbacError(err);
        }
    }
}
