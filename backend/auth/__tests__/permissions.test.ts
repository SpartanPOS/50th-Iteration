import { describe, expect, test } from "bun:test";
import {
    canGranterAssignPermission,
    checkPrivilegeEscalation,
    detectInheritanceCycle,
    evaluatePermission,
    evaluatePermissions,
    isValidActionName,
    isValidNamespaceName,
    isValidPermission,
    isValidRoleName,
    parsePermission,
    permissionMatches,
    resolveEffectivePermissions,
    validatePermissionsAgainstNamespaces,
    type EffectivePermissions,
    type PermissionNamespaceRecord,
    type RoleRecord,
} from "../permissions.ts";

describe("Namespace RBAC Permission Engine", () => {
    test("validates namespace, action, role, and permission syntax", () => {
        expect(isValidNamespaceName("items")).toBe(true);
        expect(isValidNamespaceName("rbac:roles")).toBe(true);
        expect(isValidNamespaceName("inventory:warehouse-1:stock_levels")).toBe(true);
        expect(isValidNamespaceName("")).toBe(false);
        expect(isValidNamespaceName("123invalid")).toBe(false);
        expect(isValidNamespaceName("items::read")).toBe(false);
        expect(isValidNamespaceName("items:read:a:b:c:d:e")).toBe(false); // depth > 6

        expect(isValidActionName("read")).toBe(true);
        expect(isValidActionName("bulk_export")).toBe(true);
        expect(isValidActionName("*")).toBe(false);
        expect(isValidActionName("read:write")).toBe(false);

        expect(isValidRoleName("admin")).toBe(true);
        expect(isValidRoleName("shift_lead-1")).toBe(true);
        expect(isValidRoleName("a")).toBe(false); // < 2 chars
        expect(isValidRoleName("bad role")).toBe(false);

        expect(isValidPermission("*")).toBe(true);
        expect(isValidPermission("items:*")).toBe(true);
        expect(isValidPermission("items:read")).toBe(true);
        expect(isValidPermission("rbac:roles:write")).toBe(true);
        expect(isValidPermission("items")).toBe(false); // missing action
        expect(isValidPermission("*:read")).toBe(false);
        expect(isValidPermission("items:*:read")).toBe(false);
    });

    test("matches wildcards strictly on colon segment boundaries", () => {
        expect(permissionMatches("*", "items:read")).toBe(true);
        expect(permissionMatches("*", "rbac:roles:delete")).toBe(true);
        expect(permissionMatches("items:*", "items:read")).toBe(true);
        expect(permissionMatches("items:*", "items:prices:write")).toBe(true);
        expect(permissionMatches("rbac:*", "rbac:roles:write")).toBe(true);
        expect(permissionMatches("rbac:*", "rbac:namespaces:read")).toBe(true);

        // Segment-boundary safety: `item:*` must NOT match `items:read`
        expect(permissionMatches("item:*", "items:read")).toBe(false);
        expect(permissionMatches("items:read", "items:write")).toBe(false);
        expect(permissionMatches("items:read", "items:*")).toBe(false);
        expect(permissionMatches("items:*", "*")).toBe(false);
    });

    test("evaluates permissions with default-deny and deny-overrides-allow", () => {
        const effective: EffectivePermissions = {
            allowed: ["items:*", "menu:read"],
            denied: ["items:delete"],
            roles: ["manager"],
        };

        expect(evaluatePermission(effective, "items:read")).toBe(true);
        expect(evaluatePermission(effective, "items:write")).toBe(true);
        expect(evaluatePermission(effective, "items:delete")).toBe(false); // explicit deny wins
        expect(evaluatePermission(effective, "menu:read")).toBe(true);
        expect(evaluatePermission(effective, "menu:write")).toBe(false); // default deny
        expect(evaluatePermission(effective, "users:read")).toBe(false);

        // Even global wildcard `*` is overridden by explicit deny
        const restrictedAdmin: EffectivePermissions = {
            allowed: ["*"],
            denied: ["tx:simulate"],
            roles: ["admin"],
        };
        expect(evaluatePermission(restrictedAdmin, "users:write")).toBe(true);
        expect(evaluatePermission(restrictedAdmin, "tx:simulate")).toBe(false);

        // Malformed or wildcard required permission fails closed
        expect(evaluatePermission(restrictedAdmin, "*")).toBe(false);
        expect(evaluatePermission(restrictedAdmin, "items:*")).toBe(false);
        expect(evaluatePermission(restrictedAdmin, "not-valid")).toBe(false);

        expect(evaluatePermissions(effective, ["items:read", "menu:read"], "all")).toBe(true);
        expect(evaluatePermissions(effective, ["items:read", "items:delete"], "all")).toBe(false);
        expect(evaluatePermissions(effective, ["items:delete", "menu:read"], "any")).toBe(true);
    });

    test("prevents privilege escalation when assigning permissions", () => {
        const manager: EffectivePermissions = {
            allowed: ["items:*", "menu:read"],
            denied: ["items:delete"],
            roles: ["manager"],
        };

        expect(canGranterAssignPermission(manager, "items:read")).toBe(true);
        expect(canGranterAssignPermission(manager, "items:write")).toBe(true);
        expect(canGranterAssignPermission(manager, "items:delete")).toBe(false);
        // Manager cannot grant `items:*` because manager is denied `items:delete` inside `items:*`!
        expect(canGranterAssignPermission(manager, "items:*")).toBe(false);
        expect(canGranterAssignPermission(manager, "users:write")).toBe(false);
        expect(canGranterAssignPermission(manager, "*")).toBe(false);

        const escalation = checkPrivilegeEscalation(["items:read", "users:write", "*"], manager);
        expect(escalation.allowed).toBe(false);
        expect(escalation.unauthorized).toEqual(["users:write", "*"]);

        const superAdmin: EffectivePermissions = {
            allowed: ["*"],
            denied: [],
            roles: ["admin"],
        };
        expect(canGranterAssignPermission(superAdmin, "*")).toBe(true);
        expect(canGranterAssignPermission(superAdmin, "items:*")).toBe(true);
    });

    test("validates permissions against registered namespaces", () => {
        const now = new Date().toISOString();
        const namespaces = new Map<string, PermissionNamespaceRecord>([
            ["items", { id: "1", name: "items", description: "", actions: ["read", "write"], system: true, createdAt: now, updatedAt: now, touchedBy: null }],
            ["rbac:roles", { id: "2", name: "rbac:roles", description: "", actions: ["read", "write"], system: true, createdAt: now, updatedAt: now, touchedBy: null }],
        ]);

        expect(validatePermissionsAgainstNamespaces(["*", "items:read", "items:*", "rbac:*", "rbac:roles:write"], namespaces)).toEqual({
            valid: true,
            invalid: [],
        });

        const invalidRes = validatePermissionsAgainstNamespaces(["items:delete", "unknown:read", "unknown:*"], namespaces);
        expect(invalidRes.valid).toBe(false);
        expect(invalidRes.invalid).toEqual(["items:delete", "unknown:read", "unknown:*"]);
    });

    test("resolves inherited roles and detects inheritance cycles", () => {
        const now = new Date().toISOString();
        const roles = new Map<string, RoleRecord>([
            ["base", { id: "1", name: "base", description: "", permissions: ["items:read"], deniedPermissions: [], inherits: [], system: false, createdAt: now, updatedAt: now, touchedBy: null }],
            ["mid", { id: "2", name: "mid", description: "", permissions: ["items:write"], deniedPermissions: [], inherits: ["base"], system: false, createdAt: now, updatedAt: now, touchedBy: null }],
            ["top", { id: "3", name: "top", description: "", permissions: ["menu:read"], deniedPermissions: ["items:write"], inherits: ["mid"], system: false, createdAt: now, updatedAt: now, touchedBy: null }],
        ]);

        expect(detectInheritanceCycle("base", ["top"], roles)).toBe(true);
        expect(detectInheritanceCycle("top", ["base"], roles)).toBe(false);

        const eff = resolveEffectivePermissions(["top"], roles, ["categories:read"], []);
        expect(eff.allowed.sort()).toEqual(["categories:read", "items:read", "items:write", "menu:read"]);
        expect(eff.denied).toEqual(["items:write"]);
        expect(evaluatePermission(eff, "items:read")).toBe(true);
        expect(evaluatePermission(eff, "items:write")).toBe(false); // denied in top
        expect(evaluatePermission(eff, "categories:read")).toBe(true);
    });

    test("normalizes parsed permission casing and whitespace", () => {
        const parsed = parsePermission("  RBAC:Roles:Write  ");
        expect(parsed?.raw).toBe("rbac:roles:write");
        expect(parsed?.namespace).toBe("rbac:roles");
        expect(parsed?.action).toBe("write");
    });
});
