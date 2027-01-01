import { randomUUID } from "crypto";
import { getAuthStore } from "./store.ts";
import {
    canGranterAssignPermission,
    checkPrivilegeEscalation,
    detectInheritanceCycle,
    evaluatePermission,
    isValidActionName,
    isValidNamespaceName,
    isValidRoleName,
    normalizeIdentifier,
    normalizePermissions,
    resolveEffectivePermissions,
    validatePermissionsAgainstNamespaces,
    type EffectivePermissions,
    type PermissionNamespaceRecord,
    type RoleRecord,
} from "./permissions.ts";

const NS_INDEX_KEY = "rbac:namespaces:index";
const NS_KEY_PREFIX = "rbac:namespace:";
const ROLE_INDEX_KEY = "rbac:roles:index";
const ROLE_KEY_PREFIX = "rbac:role:";

export class RbacError extends Error {
    statusCode: number;
    details?: Record<string, unknown>;

    constructor(message: string, statusCode: number = 400, details?: Record<string, unknown>) {
        super(message);
        this.name = "RbacError";
        this.statusCode = statusCode;
        this.details = details;
    }
}

export const SYSTEM_NAMESPACES: ReadonlyArray<{
    name: string;
    description: string;
    actions: string[];
}> = [
    { name: "items", description: "Manage catalog items", actions: ["read", "write", "delete"] },
    { name: "menu", description: "Manage POS menus", actions: ["read", "write", "delete"] },
    { name: "categories", description: "Manage item categories", actions: ["read", "write", "delete"] },
    { name: "users", description: "Manage user accounts", actions: ["read", "write", "delete"] },
    { name: "tx", description: "Process point-of-sale transactions", actions: ["read", "create", "process", "simulate", "discount", "void"] },
    { name: "features", description: "Manage and execute modular POS features", actions: ["read", "write", "delete", "execute"] },
    { name: "modules", description: "Discover, install, toggle, and configure backend modules", actions: ["read", "install", "configure", "uninstall"] },
    { name: "devices", description: "Register and manage POS terminal devices", actions: ["read", "register", "manage"] },
    { name: "rbac:namespaces", description: "Configure RBAC permission namespaces", actions: ["read", "write", "delete"] },
    { name: "rbac:roles", description: "Configure RBAC roles and role permissions", actions: ["read", "write", "delete"] },
    { name: "rbac:users", description: "Inspect and assign user roles and permissions", actions: ["read", "assign"] },
    { name: "ws", description: "Real-time WebSocket event stream access", actions: ["connect", "broadcast"] },
];

export const SYSTEM_ROLES: ReadonlyArray<{
    name: string;
    description: string;
    permissions: string[];
    deniedPermissions: string[];
    inherits: string[];
}> = [
    {
        name: "admin",
        description: "Full administrative access across all namespaces",
        permissions: ["*"],
        deniedPermissions: [],
        inherits: [],
    },
    {
        name: "manager",
        description: "Store manager with catalog, menu, category, feature, and user read permissions",
        permissions: ["items:*", "menu:*", "categories:*", "features:*", "tx:discount", "tx:void", "users:read", "devices:read"],
        deniedPermissions: [],
        inherits: ["cashier"],
    },
    {
        name: "cashier",
        description: "Point-of-sale operator able to browse catalog, execute features, and process transactions",
        permissions: ["items:read", "menu:read", "categories:read", "features:read", "features:execute", "tx:read", "tx:create", "tx:process", "ws:connect"],
        deniedPermissions: [],
        inherits: [],
    },
];

export interface CreateNamespaceInput {
    name: string;
    description?: string;
    actions: string[];
}

export interface UpdateNamespaceInput {
    description?: string;
    actions?: string[];
}

export interface CreateRoleInput {
    name: string;
    description?: string;
    permissions?: string[];
    deniedPermissions?: string[];
    inherits?: string[];
}

export interface UpdateRoleInput {
    description?: string;
    permissions?: string[];
    deniedPermissions?: string[];
    inherits?: string[];
}

export class RbacService {
    private initialized = false;

    async initialize(): Promise<void> {
        const now = new Date().toISOString();
        const store = getAuthStore();

        for (const ns of SYSTEM_NAMESPACES) {
            const key = `${NS_KEY_PREFIX}${ns.name}`;
            const existing = await store.get(key);
            if (!existing) {
                const record: PermissionNamespaceRecord = {
                    id: randomUUID(),
                    name: ns.name,
                    description: ns.description,
                    actions: [...ns.actions],
                    system: true,
                    createdAt: now,
                    updatedAt: now,
                    touchedBy: "system",
                };
                await store.set(key, JSON.stringify(record));
                await store.sAdd(NS_INDEX_KEY, ns.name);
            }
        }

        for (const role of SYSTEM_ROLES) {
            const key = `${ROLE_KEY_PREFIX}${role.name}`;
            const existing = await store.get(key);
            if (!existing) {
                const record: RoleRecord = {
                    id: randomUUID(),
                    name: role.name,
                    description: role.description,
                    permissions: [...role.permissions],
                    deniedPermissions: [...role.deniedPermissions],
                    inherits: [...role.inherits],
                    system: true,
                    createdAt: now,
                    updatedAt: now,
                    touchedBy: "system",
                };
                await store.set(key, JSON.stringify(record));
                await store.sAdd(ROLE_INDEX_KEY, role.name);
            }
        }

        this.initialized = true;
    }

    async ensureInitialized(): Promise<void> {
        if (!this.initialized) {
            await this.initialize();
        }
    }

    resetInitializationFlag(): void {
        this.initialized = false;
    }

    // ==================== Namespaces ====================

    async listNamespaces(): Promise<PermissionNamespaceRecord[]> {
        await this.ensureInitialized();
        const store = getAuthStore();
        const names = await store.sMembers(NS_INDEX_KEY);
        const records: PermissionNamespaceRecord[] = [];

        for (const name of names) {
            const raw = await store.get(`${NS_KEY_PREFIX}${name}`);
            if (raw) {
                try {
                    records.push(JSON.parse(raw) as PermissionNamespaceRecord);
                } catch {
                    // Ignore corrupted entries
                }
            }
        }

        return records.sort((a, b) => a.name.localeCompare(b.name));
    }

    async getNamespaceMap(): Promise<Map<string, PermissionNamespaceRecord>> {
        const list = await this.listNamespaces();
        return new Map(list.map((ns) => [ns.name, ns]));
    }

    async getNamespace(name: string): Promise<PermissionNamespaceRecord | null> {
        await this.ensureInitialized();
        const normalized = normalizeIdentifier(name);
        if (!isValidNamespaceName(normalized)) return null;
        const raw = await getAuthStore().get(`${NS_KEY_PREFIX}${normalized}`);
        if (!raw) return null;
        return JSON.parse(raw) as PermissionNamespaceRecord;
    }

    async createNamespace(
        input: CreateNamespaceInput,
        actorId: string
    ): Promise<PermissionNamespaceRecord> {
        await this.ensureInitialized();
        const name = normalizeIdentifier(input.name);
        if (!isValidNamespaceName(name)) {
            throw new RbacError(
                "Invalid namespace name. Must be lowercase colon-delimited segments matching [a-z][a-z0-9_-]*",
                400
            );
        }

        const existing = await this.getNamespace(name);
        if (existing) {
            throw new RbacError(`Namespace '${name}' already exists`, 409);
        }

        const actions = this.validateAndNormalizeActions(input.actions);
        const now = new Date().toISOString();

        const record: PermissionNamespaceRecord = {
            id: randomUUID(),
            name,
            description: (input.description ?? "").trim(),
            actions,
            system: false,
            createdAt: now,
            updatedAt: now,
            touchedBy: actorId,
        };

        const store = getAuthStore();
        await store.set(`${NS_KEY_PREFIX}${name}`, JSON.stringify(record));
        await store.sAdd(NS_INDEX_KEY, name);
        return record;
    }

    async updateNamespace(
        name: string,
        input: UpdateNamespaceInput,
        actorId: string
    ): Promise<PermissionNamespaceRecord> {
        await this.ensureInitialized();
        const normalized = normalizeIdentifier(name);
        const existing = await this.getNamespace(normalized);
        if (!existing) {
            throw new RbacError(`Namespace '${normalized}' not found`, 404);
        }

        let actions = existing.actions;
        if (input.actions !== undefined) {
            const nextActions = this.validateAndNormalizeActions(input.actions);
            // System namespaces cannot drop built-in actions to avoid breaking core route guards
            if (existing.system) {
                const systemDef = SYSTEM_NAMESPACES.find((ns) => ns.name === existing.name);
                if (systemDef) {
                    const missingSystemActions = systemDef.actions.filter((a) => !nextActions.includes(a));
                    if (missingSystemActions.length > 0) {
                        throw new RbacError(
                            `Cannot remove built-in actions from system namespace '${existing.name}'`,
                            400,
                            { missingSystemActions }
                        );
                    }
                }
            }
            actions = nextActions;
        }

        const updated: PermissionNamespaceRecord = {
            ...existing,
            description: input.description !== undefined ? input.description.trim() : existing.description,
            actions,
            updatedAt: new Date().toISOString(),
            touchedBy: actorId,
        };

        await getAuthStore().set(`${NS_KEY_PREFIX}${normalized}`, JSON.stringify(updated));
        return updated;
    }

    async deleteNamespace(name: string): Promise<void> {
        await this.ensureInitialized();
        const normalized = normalizeIdentifier(name);
        const existing = await this.getNamespace(normalized);
        if (!existing) {
            throw new RbacError(`Namespace '${normalized}' not found`, 404);
        }
        if (existing.system) {
            throw new RbacError(`Cannot delete system namespace '${normalized}'`, 403);
        }

        // Prevent deleting a namespace still referenced by any role
        const roles = await this.listRoles();
        const referencingRoles = roles
            .filter((role) =>
                [...role.permissions, ...role.deniedPermissions].some(
                    (perm) => perm === `${normalized}:*` || perm.startsWith(`${normalized}:`)
                )
            )
            .map((r) => r.name);

        if (referencingRoles.length > 0) {
            throw new RbacError(
                `Cannot delete namespace '${normalized}' while referenced by roles`,
                409,
                { referencingRoles }
            );
        }

        const store = getAuthStore();
        await store.del(`${NS_KEY_PREFIX}${normalized}`);
        await store.sRem(NS_INDEX_KEY, normalized);
    }

    private validateAndNormalizeActions(actions: string[]): string[] {
        if (!Array.isArray(actions) || actions.length === 0) {
            throw new RbacError("Namespace must define at least one action", 400);
        }
        const normalized = new Set<string>();
        const invalid: string[] = [];
        for (const action of actions) {
            if (!isValidActionName(action)) {
                invalid.push(String(action));
            } else {
                normalized.add(normalizeIdentifier(action));
            }
        }
        if (invalid.length > 0) {
            throw new RbacError("Invalid action name(s)", 400, { invalid });
        }
        return Array.from(normalized);
    }

    // ==================== Roles ====================

    async listRoles(): Promise<RoleRecord[]> {
        await this.ensureInitialized();
        const store = getAuthStore();
        const names = await store.sMembers(ROLE_INDEX_KEY);
        const records: RoleRecord[] = [];

        for (const name of names) {
            const raw = await store.get(`${ROLE_KEY_PREFIX}${name}`);
            if (raw) {
                try {
                    records.push(JSON.parse(raw) as RoleRecord);
                } catch {
                    // Ignore corrupted entries
                }
            }
        }

        return records.sort((a, b) => a.name.localeCompare(b.name));
    }

    async getRoleMap(): Promise<Map<string, RoleRecord>> {
        const list = await this.listRoles();
        return new Map(list.map((role) => [role.name, role]));
    }

    async getRole(name: string): Promise<RoleRecord | null> {
        await this.ensureInitialized();
        const normalized = normalizeIdentifier(name);
        if (!isValidRoleName(normalized)) return null;
        const raw = await getAuthStore().get(`${ROLE_KEY_PREFIX}${normalized}`);
        if (!raw) return null;
        return JSON.parse(raw) as RoleRecord;
    }

    async createRole(
        input: CreateRoleInput,
        actorId: string,
        actorEffective?: EffectivePermissions
    ): Promise<RoleRecord> {
        await this.ensureInitialized();
        const name = normalizeIdentifier(input.name);
        if (!isValidRoleName(name)) {
            throw new RbacError(
                "Invalid role name. Must be 2-64 lowercase alphanumeric characters, hyphens, or underscores starting with a letter",
                400
            );
        }

        const existing = await this.getRole(name);
        if (existing) {
            throw new RbacError(`Role '${name}' already exists`, 409);
        }

        const permissions = input.permissions ?? [];
        const deniedPermissions = input.deniedPermissions ?? [];
        const inherits = (input.inherits ?? []).map(normalizeIdentifier);

        await this.validateRoleConfiguration(name, permissions, deniedPermissions, inherits, actorEffective);

        const now = new Date().toISOString();
        const record: RoleRecord = {
            id: randomUUID(),
            name,
            description: (input.description ?? "").trim(),
            permissions: normalizePermissions(permissions),
            deniedPermissions: normalizePermissions(deniedPermissions),
            inherits: Array.from(new Set(inherits)),
            system: false,
            createdAt: now,
            updatedAt: now,
            touchedBy: actorId,
        };

        const store = getAuthStore();
        await store.set(`${ROLE_KEY_PREFIX}${name}`, JSON.stringify(record));
        await store.sAdd(ROLE_INDEX_KEY, name);
        return record;
    }

    async updateRole(
        name: string,
        input: UpdateRoleInput,
        actorId: string,
        actorEffective?: EffectivePermissions
    ): Promise<RoleRecord> {
        await this.ensureInitialized();
        const normalized = normalizeIdentifier(name);
        const existing = await this.getRole(normalized);
        if (!existing) {
            throw new RbacError(`Role '${normalized}' not found`, 404);
        }

        const nextPermissions = input.permissions !== undefined ? input.permissions : existing.permissions;
        const nextDenied = input.deniedPermissions !== undefined ? input.deniedPermissions : existing.deniedPermissions;
        const nextInherits = input.inherits !== undefined
            ? input.inherits.map(normalizeIdentifier)
            : existing.inherits;

        // Anti-lockout invariant: the built-in `admin` role must always retain RBAC administration rights
        if (existing.name === "admin") {
            const candidateEffective: EffectivePermissions = {
                allowed: normalizePermissions(nextPermissions),
                denied: normalizePermissions(nextDenied),
                roles: ["admin"],
            };
            const mandatoryAdminPerms = [
                "rbac:namespaces:read",
                "rbac:namespaces:write",
                "rbac:roles:read",
                "rbac:roles:write",
                "rbac:users:read",
                "rbac:users:assign",
            ];
            const missingMandatory = mandatoryAdminPerms.filter(
                (perm) => !evaluatePermission(candidateEffective, perm)
            );
            if (missingMandatory.length > 0) {
                throw new RbacError(
                    "Anti-lockout violation: 'admin' role must retain core RBAC management permissions",
                    400,
                    { missingMandatory }
                );
            }
        }

        await this.validateRoleConfiguration(
            normalized,
            nextPermissions,
            nextDenied,
            nextInherits,
            actorEffective
        );

        const updated: RoleRecord = {
            ...existing,
            description: input.description !== undefined ? input.description.trim() : existing.description,
            permissions: normalizePermissions(nextPermissions),
            deniedPermissions: normalizePermissions(nextDenied),
            inherits: Array.from(new Set(nextInherits)),
            updatedAt: new Date().toISOString(),
            touchedBy: actorId,
        };

        await getAuthStore().set(`${ROLE_KEY_PREFIX}${normalized}`, JSON.stringify(updated));
        return updated;
    }

    async deleteRole(name: string): Promise<void> {
        await this.ensureInitialized();
        const normalized = normalizeIdentifier(name);
        const existing = await this.getRole(normalized);
        if (!existing) {
            throw new RbacError(`Role '${normalized}' not found`, 404);
        }
        if (existing.system) {
            throw new RbacError(`Cannot delete system role '${normalized}'`, 403);
        }

        // Prevent deleting a role that another role inherits from
        const roles = await this.listRoles();
        const childRoles = roles
            .filter((r) => r.inherits.includes(normalized))
            .map((r) => r.name);
        if (childRoles.length > 0) {
            throw new RbacError(
                `Cannot delete role '${normalized}' because other roles inherit from it`,
                409,
                { childRoles }
            );
        }

        const store = getAuthStore();
        await store.del(`${ROLE_KEY_PREFIX}${normalized}`);
        await store.sRem(ROLE_INDEX_KEY, normalized);
    }

    private async validateRoleConfiguration(
        roleName: string,
        permissions: string[],
        deniedPermissions: string[],
        inherits: string[],
        actorEffective?: EffectivePermissions
    ): Promise<void> {
        const namespaces = await this.getNamespaceMap();
        const rolesMap = await this.getRoleMap();

        const permValidation = validatePermissionsAgainstNamespaces(permissions, namespaces);
        if (!permValidation.valid) {
            throw new RbacError("Invalid or unregistered permission(s) in 'permissions'", 400, {
                invalid: permValidation.invalid,
            });
        }

        const deniedValidation = validatePermissionsAgainstNamespaces(deniedPermissions, namespaces);
        if (!deniedValidation.valid) {
            throw new RbacError("Invalid or unregistered permission(s) in 'deniedPermissions'", 400, {
                invalid: deniedValidation.invalid,
            });
        }

        // Verify inherited roles exist and do not introduce cycles
        for (const parent of inherits) {
            if (parent === roleName) {
                throw new RbacError(`Role '${roleName}' cannot inherit from itself`, 400);
            }
            if (!rolesMap.has(parent)) {
                throw new RbacError(`Inherited role '${parent}' does not exist`, 400);
            }
        }

        if (detectInheritanceCycle(roleName, inherits, rolesMap)) {
            throw new RbacError(`Role inheritance cycle detected for '${roleName}'`, 400);
        }

        // Privilege escalation guard: actor cannot grant permissions they do not hold themselves
        if (actorEffective) {
            const directCheck = checkPrivilegeEscalation(normalizePermissions(permissions), actorEffective);
            if (!directCheck.allowed) {
                throw new RbacError(
                    "Privilege escalation denied: cannot grant permissions you do not hold",
                    403,
                    { unauthorized: directCheck.unauthorized }
                );
            }

            // Also verify permissions inherited from parent roles do not exceed actor's privileges
            if (inherits.length > 0) {
                const inheritedEffective = resolveEffectivePermissions(inherits, rolesMap);
                const inheritedCheck = checkPrivilegeEscalation(inheritedEffective.allowed, actorEffective);
                if (!inheritedCheck.allowed) {
                    throw new RbacError(
                        "Privilege escalation denied: inherited role grants permissions you do not hold",
                        403,
                        { unauthorized: inheritedCheck.unauthorized }
                    );
                }
            }
        }
    }

    // ==================== Resolution & Validation Helpers ====================

    async resolveEffectiveForUser(
        roleNames: string[],
        directPermissions: string[] = [],
        deniedPermissions: string[] = []
    ): Promise<EffectivePermissions> {
        await this.ensureInitialized();
        const rolesMap = await this.getRoleMap();
        return resolveEffectivePermissions(roleNames, rolesMap, directPermissions, deniedPermissions);
    }

    async validateUserRoleAssignment(
        roleNames: string[],
        actorEffective?: EffectivePermissions
    ): Promise<string[]> {
        await this.ensureInitialized();
        if (!Array.isArray(roleNames) || roleNames.length === 0) {
            throw new RbacError("User must be assigned at least one role", 400);
        }

        const rolesMap = await this.getRoleMap();
        const normalizedRoles: string[] = [];

        for (const rawName of roleNames) {
            const normalized = normalizeIdentifier(rawName);
            if (!rolesMap.has(normalized)) {
                throw new RbacError(`Role '${rawName}' does not exist`, 400);
            }
            if (!normalizedRoles.includes(normalized)) {
                normalizedRoles.push(normalized);
            }
        }

        if (actorEffective) {
            const candidateEffective = resolveEffectivePermissions(normalizedRoles, rolesMap);
            const escalation = checkPrivilegeEscalation(candidateEffective.allowed, actorEffective);
            if (!escalation.allowed) {
                throw new RbacError(
                    "Privilege escalation denied: cannot assign roles with permissions you do not hold",
                    403,
                    { unauthorized: escalation.unauthorized }
                );
            }
        }

        return normalizedRoles;
    }

    async validateUserDirectPermissions(
        directPermissions: string[],
        deniedPermissions: string[],
        actorEffective?: EffectivePermissions
    ): Promise<{ directPermissions: string[]; deniedPermissions: string[] }> {
        await this.ensureInitialized();
        const namespaces = await this.getNamespaceMap();

        const directCheck = validatePermissionsAgainstNamespaces(directPermissions, namespaces);
        if (!directCheck.valid) {
            throw new RbacError("Invalid or unregistered permission(s) in 'directPermissions'", 400, {
                invalid: directCheck.invalid,
            });
        }

        const deniedCheck = validatePermissionsAgainstNamespaces(deniedPermissions, namespaces);
        if (!deniedCheck.valid) {
            throw new RbacError("Invalid or unregistered permission(s) in 'deniedPermissions'", 400, {
                invalid: deniedCheck.invalid,
            });
        }

        const normalizedDirect = normalizePermissions(directPermissions);
        const normalizedDenied = normalizePermissions(deniedPermissions);

        if (actorEffective) {
            for (const perm of normalizedDirect) {
                if (!canGranterAssignPermission(actorEffective, perm)) {
                    throw new RbacError(
                        `Privilege escalation denied: cannot grant permission '${perm}'`,
                        403,
                        { unauthorized: [perm] }
                    );
                }
            }
        }

        return {
            directPermissions: normalizedDirect,
            deniedPermissions: normalizedDenied,
        };
    }
}

export const rbacService = new RbacService();
