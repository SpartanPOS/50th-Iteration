import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
    fetchCurrentAdmin,
    getStoredAdminToken,
    loginAdmin,
    logoutAdmin,
    setStoredAdminToken,
} from "../api";
import type { AuthUser, EffectivePermissions } from "../types";

interface AdminAuthContextValue {
    user: AuthUser | null;
    effectivePermissions: EffectivePermissions | null;
    isLoading: boolean;
    login: (username: string, password: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    logout: () => Promise<void>;
    can: (permission: string) => boolean;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

function permissionMatches(rule: string, target: string): boolean {
    const r = rule.trim().toLowerCase();
    const t = target.trim().toLowerCase();
    if (!r || !t) return false;
    if (r === "*" || r === "*:*") return true;
    if (r.endsWith(":*")) {
        const ns = r.slice(0, -2);
        return t.startsWith(`${ns}:`);
    }
    return r === t;
}

function evaluatePermission(
    effective: EffectivePermissions | null,
    requiredPermission: string
): boolean {
    if (!effective) return false;
    for (const denied of effective.denied) {
        if (permissionMatches(denied, requiredPermission)) return false;
    }
    for (const allowed of effective.allowed) {
        if (permissionMatches(allowed, requiredPermission)) return true;
    }
    return false;
}

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [effectivePermissions, setEffectivePermissions] = useState<EffectivePermissions | null>(
        null
    );
    const [isLoading, setIsLoading] = useState(true);

    const hydrate = useCallback(async (explicitToken?: string): Promise<{ ok: boolean; error?: string }> => {
        const token = explicitToken ?? getStoredAdminToken();
        if (!token) {
            setUser(null);
            setEffectivePermissions(null);
            setIsLoading(false);
            return { ok: false };
        }

        const res = await fetchCurrentAdmin(token);
        if (!res.ok) {
            setStoredAdminToken(null);
            setUser(null);
            setEffectivePermissions(null);
            setIsLoading(false);
            return { ok: false, error: res.error };
        }

        const canReadModules = evaluatePermission(res.data.effectivePermissions, "modules:read");
        if (!canReadModules) {
            await logoutAdmin();
            setUser(null);
            setEffectivePermissions(null);
            setIsLoading(false);
            return {
                ok: false,
                error: "Access denied: this console requires the 'modules:read' permission (Admin role).",
            };
        }

        setUser(res.data.user);
        setEffectivePermissions(res.data.effectivePermissions);
        setIsLoading(false);
        return { ok: true };
    }, []);

    useEffect(() => {
        void hydrate();
    }, [hydrate]);

    const login = useCallback(
        async (
            username: string,
            password: string
        ): Promise<{ ok: true } | { ok: false; error: string }> => {
            const loginRes = await loginAdmin(username, password);
            if (!loginRes.ok) {
                return { ok: false, error: loginRes.error };
            }

            setStoredAdminToken(loginRes.data.token);
            const check = await hydrate(loginRes.data.token);
            if (!check.ok) {
                return {
                    ok: false,
                    error: check.error ?? "Failed to verify administrator permissions.",
                };
            }
            return { ok: true };
        },
        [hydrate]
    );

    const logout = useCallback(async () => {
        await logoutAdmin();
        setUser(null);
        setEffectivePermissions(null);
    }, []);

    const can = useCallback(
        (permission: string) => evaluatePermission(effectivePermissions, permission),
        [effectivePermissions]
    );

    const value = useMemo<AdminAuthContextValue>(
        () => ({ user, effectivePermissions, isLoading, login, logout, can }),
        [user, effectivePermissions, isLoading, login, logout, can]
    );

    return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth(): AdminAuthContextValue {
    const ctx = useContext(AdminAuthContext);
    if (!ctx) throw new Error("useAdminAuth must be used inside AdminAuthProvider");
    return ctx;
}
