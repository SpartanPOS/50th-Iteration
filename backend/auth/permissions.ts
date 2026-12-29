/**
 * Namespace-based RBAC Permission Engine
 *
 * Permission format:
 *   - Global wildcard: `*`
 *   - Namespace wildcard: `<namespace>:*` (e.g. `items:*`, `rbac:*`, `rbac:roles:*`)
 *   - Specific permission: `<namespace>:<action>` (e.g. `items:read`, `rbac:roles:write`)
 *
 * Namespaces are colon-delimited lowercase segments:
 *   e.g. `items`, `tx`, `rbac:roles`, `inventory:warehouse`
 *
 * Evaluation semantics:
 *   1. Default deny (if no allow rule matches, access is denied).
 *   2. Explicit deny ALWAYS overrides allow (even `*`).
 *   3. Wildcards match on colon segment boundaries (`item:*` does NOT match `items:read`).
 *   4. Role inheritance is resolved recursively with cycle protection.
 */

const SEGMENT_REGEX = /^[a-z][a-z0-9_-]*$/;
const MAX_NAMESPACE_LENGTH = 128;
const MAX_ACTION_LENGTH = 64;
const MAX_NAMESPACE_DEPTH = 6;
const ROLE_NAME_REGEX = /^[a-z][a-z0-9_-]{1,63}$/;

export interface PermissionNamespaceRecord {
    id: string;
    name: string;
    description: string;
    actions: string[];
    system: boolean;
    createdAt: string;
    updatedAt: string;
    touchedBy: string | null;
}

export interface RoleRecord {
    id: string;
    name: string;
    description: string;
    permissions: string[];
    deniedPermissions: string[];
    inherits: string[];
    system: boolean;
    createdAt: string;
    updatedAt: string;
    touchedBy: string | null;
}

export interface EffectivePermissions {
    allowed: string[];
    denied: string[];
    roles: string[];
}

export interface ParsedPermission {
    raw: string;
    isGlobalWildcard: boolean;
    isNamespaceWildcard: boolean;
    namespace: string;
    action: string;
    segments: string[];
}

export function normalizeIdentifier(value: string): string {
    return value.trim().toLowerCase();
}

export function isValidRoleName(name: string): boolean {
    if (typeof name !== "string") return false;
    return ROLE_NAME_REGEX.test(name.trim().toLowerCase());
}

export function isValidNamespaceName(namespace: string): boolean {
    if (typeof namespace !== "string") return false;
    const normalized = normalizeIdentifier(namespace);
    if (normalized.length === 0 || normalized.length > MAX_NAMESPACE_LENGTH) {
        return false;
    }
    const segments = normalized.split(":");
    if (segments.length === 0 || segments.length > MAX_NAMESPACE_DEPTH) {
        return false;
    }
    return segments.every((seg) => SEGMENT_REGEX.test(seg));
}

export function isValidActionName(action: string): boolean {
    if (typeof action !== "string") return false;
    const normalized = normalizeIdentifier(action);
    if (normalized.length === 0 || normalized.length > MAX_ACTION_LENGTH) {
        return false;
    }
    return SEGMENT_REGEX.test(normalized);
}

export function parsePermission(permission: string): ParsedPermission | null {
    if (typeof permission !== "string") return null;
    const normalized = normalizeIdentifier(permission);
    if (normalized.length === 0 || normalized.length > MAX_NAMESPACE_LENGTH + MAX_ACTION_LENGTH + 1) {
        return null;
    }

    if (normalized === "*" || normalized === "*:*") {
        return {
            raw: "*",
            isGlobalWildcard: true,
            isNamespaceWildcard: false,
            namespace: "*",
            action: "*",
            segments: ["*"],
        };
    }

    const segments = normalized.split(":");
    if (segments.length < 2 || segments.length > MAX_NAMESPACE_DEPTH + 1) {
        return null;
    }

    const action = segments[segments.length - 1]!;
    const namespaceSegments = segments.slice(0, -1);
    const namespace = namespaceSegments.join(":");

    if (!isValidNamespaceName(namespace)) {
        return null;
    }

    if (action === "*") {
        return {
            raw: `${namespace}:*`,
            isGlobalWildcard: false,
            isNamespaceWildcard: true,
            namespace,
            action: "*",
            segments,
        };
    }

    if (!isValidActionName(action)) {
        return null;
    }

    return {
        raw: `${namespace}:${action}`,
        isGlobalWildcard: false,
        isNamespaceWildcard: false,
        namespace,
        action,
        segments,
    };
}

export function isValidPermission(permission: string): boolean {
    return parsePermission(permission) !== null;
}

export function normalizePermissions(permissions: string[]): string[] {
    const unique = new Set<string>();
    for (const perm of permissions) {
        const parsed = parsePermission(perm);
        if (parsed) {
            unique.add(parsed.raw);
        }
    }
    return Array.from(unique);
}

/**
 * Checks whether a single granted (or denied) rule matches a required concrete permission.
 * Examples:
 *   - `*` matches `items:read`, `rbac:roles:write`
 *   - `items:*` matches `items:read`, `items:delete`, `items:prices:write`
 *   - `rbac:*` matches `rbac:roles:write`, `rbac:namespaces:read`
 *   - `item:*` does NOT match `items:read` (segment-boundary safe)
 *   - `items:read` matches only `items:read`
 */
export function permissionMatches(rule: string, target: string): boolean {
    const parsedRule = parsePermission(rule);
    const parsedTarget = parsePermission(target);

    if (!parsedRule || !parsedTarget) {
        return false;
    }

    if (parsedRule.isGlobalWildcard) {
        return true;
    }

    if (parsedTarget.isGlobalWildcard) {
        // Only global wildcard matches global wildcard
        return false;
    }

    if (parsedRule.isNamespaceWildcard) {
        // Rule is `<ns>:*`
        // Target can be `<ns>:<action>`, `<ns>:*`, or `<ns>:<sub...>:<action>`
        if (parsedTarget.namespace === parsedRule.namespace) {
            return true;
        }
        return parsedTarget.namespace.startsWith(`${parsedRule.namespace}:`);
    }

    // Rule is concrete `<ns>:<action>` — only exact match
    if (parsedTarget.isNamespaceWildcard) {
        return false;
    }

    return parsedRule.raw === parsedTarget.raw;
}

/**
 * Evaluates a single required permission against a user's effective permissions.
 * Deny ALWAYS overrides Allow. Unmatched permissions are denied by default.
 */
export function evaluatePermission(
    effective: EffectivePermissions,
    requiredPermission: string
): boolean {
    const parsedRequired = parsePermission(requiredPermission);
    if (!parsedRequired || parsedRequired.isGlobalWildcard || parsedRequired.isNamespaceWildcard) {
        // Route guards must check concrete permissions (fail closed on malformed/wildcard requirements)
        return false;
    }

    // 1. Explicit deny takes precedence over everything
    for (const deniedRule of effective.denied) {
        if (permissionMatches(deniedRule, parsedRequired.raw)) {
            return false;
        }
    }

    // 2. Check allow rules
    for (const allowedRule of effective.allowed) {
        if (permissionMatches(allowedRule, parsedRequired.raw)) {
            return true;
        }
    }

    // 3. Default deny
    return false;
}

/**
 * Evaluates a set of required permissions using `all` (AND) or `any` (OR) mode.
 */
export function evaluatePermissions(
    effective: EffectivePermissions,
    requiredPermissions: string[],
    mode: "all" | "any" = "all"
): boolean {
    if (requiredPermissions.length === 0) {
        return true;
    }

    if (mode === "any") {
        return requiredPermissions.some((perm) => evaluatePermission(effective, perm));
    }

    return requiredPermissions.every((perm) => evaluatePermission(effective, perm));
}

/**
 * Checks whether a granter is allowed to grant a given permission rule (prevents privilege escalation).
 * Unlike evaluatePermission (which only evaluates concrete permissions), this handles wildcard grants too:
 *   - To grant `*`, the granter must hold `*` (and not be denied `*`).
 *   - To grant `<ns>:*`, the granter must hold `*` or `<ns>:*` (or an ancestor `<parent>:*`) and have no deny under `<ns>`.
 *   - To grant `<ns>:<action>`, evaluatePermission(granter, `<ns>:<action>`) must be true.
 */
export function canGranterAssignPermission(
    granter: EffectivePermissions,
    candidateRule: string
): boolean {
    const parsedCandidate = parsePermission(candidateRule);
    if (!parsedCandidate) {
        return false;
    }

    // If granter has any deny matching or scoped inside the candidate rule, disallow granting it
    for (const deniedRule of granter.denied) {
        if (permissionMatches(deniedRule, parsedCandidate.raw)) {
            return false;
        }
        // If candidate is a wildcard (e.g. `items:*` or `*`) and granter is denied something inside it (e.g. `items:delete`),
        // granting `items:*` would escalate past granter's own deny!
        if (
            (parsedCandidate.isGlobalWildcard || parsedCandidate.isNamespaceWildcard) &&
            permissionMatches(parsedCandidate.raw, deniedRule)
        ) {
            return false;
        }
    }

    for (const allowedRule of granter.allowed) {
        if (permissionMatches(allowedRule, parsedCandidate.raw)) {
            return true;
        }
    }

    return false;
}

export function checkPrivilegeEscalation(
    candidatePermissions: string[],
    granter: EffectivePermissions
): { allowed: boolean; unauthorized: string[] } {
    const unauthorized: string[] = [];
    for (const perm of candidatePermissions) {
        if (!canGranterAssignPermission(granter, perm)) {
            unauthorized.push(perm);
        }
    }
    return { allowed: unauthorized.length === 0, unauthorized };
}

/**
 * Validates that every permission rule references a registered namespace (and registered action for concrete permissions).
 * Wildcards:
 *   - `*` is always structurally valid.
 *   - `<ns>:*` is valid if `<ns>` is a registered namespace OR is a parent prefix of at least one registered namespace (e.g. `rbac:*` when `rbac:roles` exists).
 *   - `<ns>:<action>` is valid if `<ns>` is registered and `<action>` is in `<ns>.actions`.
 */
export function validatePermissionsAgainstNamespaces(
    permissions: string[],
    registeredNamespaces: Map<string, PermissionNamespaceRecord>
): { valid: boolean; invalid: string[] } {
    const invalid: string[] = [];

    for (const perm of permissions) {
        const parsed = parsePermission(perm);
        if (!parsed) {
            invalid.push(perm);
            continue;
        }

        if (parsed.isGlobalWildcard) {
            continue;
        }

        if (parsed.isNamespaceWildcard) {
            const exactNs = registeredNamespaces.has(parsed.namespace);
            const hasChildNs = Array.from(registeredNamespaces.keys()).some((ns) =>
                ns.startsWith(`${parsed.namespace}:`)
            );
            if (!exactNs && !hasChildNs) {
                invalid.push(perm);
            }
            continue;
        }

        const nsRecord = registeredNamespaces.get(parsed.namespace);
        if (!nsRecord || !nsRecord.actions.includes(parsed.action)) {
            invalid.push(perm);
        }
    }

    return { valid: invalid.length === 0, invalid };
}

/**
 * Detects whether setting `inherits` on `roleName` would introduce a cycle in the role inheritance graph.
 */
export function detectInheritanceCycle(
    roleName: string,
    inherits: string[],
    rolesByName: Map<string, RoleRecord>
): boolean {
    const target = normalizeIdentifier(roleName);
    const visited = new Set<string>();
    const stack = inherits.map(normalizeIdentifier);

    while (stack.length > 0) {
        const current = stack.pop()!;
        if (current === target) {
            return true;
        }
        if (visited.has(current)) {
            continue;
        }
        visited.add(current);
        const role = rolesByName.get(current);
        if (role && role.inherits) {
            for (const parent of role.inherits) {
                stack.push(normalizeIdentifier(parent));
            }
        }
    }

    return false;
}

/**
 * Resolves effective permissions for a user given their assigned role names,
 * all known roles, direct permissions, and direct explicit denies.
 */
export function resolveEffectivePermissions(
    assignedRoleNames: string[],
    rolesByName: Map<string, RoleRecord>,
    directPermissions: string[] = [],
    directDeniedPermissions: string[] = []
): EffectivePermissions {
    const allowed = new Set<string>();
    const denied = new Set<string>();
    const resolvedRoles = new Set<string>();
    const visited = new Set<string>();

    const walkRole = (roleName: string) => {
        const normalized = normalizeIdentifier(roleName);
        if (visited.has(normalized)) {
            return;
        }
        visited.add(normalized);

        const role = rolesByName.get(normalized);
        if (!role) {
            return;
        }

        resolvedRoles.add(role.name);

        for (const perm of role.permissions ?? []) {
            const parsed = parsePermission(perm);
            if (parsed) allowed.add(parsed.raw);
        }
        for (const perm of role.deniedPermissions ?? []) {
            const parsed = parsePermission(perm);
            if (parsed) denied.add(parsed.raw);
        }

        for (const parentRole of role.inherits ?? []) {
            walkRole(parentRole);
        }
    };

    for (const roleName of assignedRoleNames) {
        walkRole(roleName);
    }

    for (const perm of directPermissions) {
        const parsed = parsePermission(perm);
        if (parsed) allowed.add(parsed.raw);
    }
    for (const perm of directDeniedPermissions) {
        const parsed = parsePermission(perm);
        if (parsed) denied.add(parsed.raw);
    }

    return {
        allowed: Array.from(allowed),
        denied: Array.from(denied),
        roles: Array.from(resolvedRoles),
    };
}
