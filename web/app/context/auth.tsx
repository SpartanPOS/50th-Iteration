import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const API_BASE = "http://localhost:3000";

export interface AuthUser {
    id: string;
    username: string;
    email: string;
    roles: string[];
    isActive?: boolean;
}

export interface EffectivePermissions {
    allowed: string[];
    denied: string[];
    roles: string[];
}

interface AuthContextValue {
    user: AuthUser | null;
    token: string | null;
    effectivePermissions: EffectivePermissions | null;
    isLocked: boolean;
    isInitializing: boolean;
    login: (username: string, password: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    lock: () => void;
    logout: () => Promise<void>;
    refreshSession: () => Promise<void>;
    can: (permission: string) => boolean;
    canAll: (permissions: string[], mode?: "all" | "any") => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function permissionMatchesClient(rule: string, target: string): boolean {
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

export function evaluateClientPermission(
    effective: EffectivePermissions | null,
    requiredPermission: string
): boolean {
    if (!effective) return false;
    for (const denied of effective.denied) {
        if (permissionMatchesClient(denied, requiredPermission)) {
            return false;
        }
    }
    for (const allowed of effective.allowed) {
        if (permissionMatchesClient(allowed, requiredPermission)) {
            return true;
        }
    }
    return false;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [token, setToken] = useState<string | null>(null);
    const [effectivePermissions, setEffectivePermissions] = useState<EffectivePermissions | null>(null);
    const [isLocked, setIsLocked] = useState(true);
    const [isInitializing, setIsInitializing] = useState(true);

    const fetchMe = useCallback(async (authToken: string): Promise<boolean> => {
        try {
            const res = await fetch(`${API_BASE}/users/auth/me`, {
                headers: { Authorization: `Bearer ${authToken}` },
            });
            if (!res.ok) {
                return false;
            }
            const data = (await res.json()) as {
                user?: AuthUser;
                effectivePermissions?: EffectivePermissions;
            };
            if (!data.user) {
                return false;
            }
            setUser(data.user);
            setEffectivePermissions(
                data.effectivePermissions ?? { allowed: [], denied: [], roles: data.user.roles ?? [] }
            );
            setToken(authToken);
            setIsLocked(false);
            return true;
        } catch {
            return false;
        }
    }, []);

    const refreshSession = useCallback(async () => {
        if (typeof window === "undefined") {
            setIsInitializing(false);
            return;
        }
        const savedToken = localStorage.getItem("token");
        if (!savedToken) {
            setUser(null);
            setToken(null);
            setEffectivePermissions(null);
            setIsLocked(true);
            setIsInitializing(false);
            return;
        }
        const ok = await fetchMe(savedToken);
        if (!ok) {
            localStorage.removeItem("token");
            setUser(null);
            setToken(null);
            setEffectivePermissions(null);
            setIsLocked(true);
        }
        setIsInitializing(false);
    }, [fetchMe]);

    useEffect(() => {
        void refreshSession();
    }, [refreshSession]);

    const login = useCallback(
        async (
            username: string,
            password: string
        ): Promise<{ ok: true } | { ok: false; error: string }> => {
            try {
                const res = await fetch(`${API_BASE}/users/auth/token`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ username: username.trim(), password }),
                });

                const data = (await res.json().catch(() => ({}))) as {
                    token?: string;
                    error?: string;
                };

                if (!res.ok || !data.token) {
                    return { ok: false, error: data.error ?? "Invalid username or password" };
                }

                localStorage.setItem("token", data.token);
                const loaded = await fetchMe(data.token);
                if (!loaded) {
                    localStorage.removeItem("token");
                    return { ok: false, error: "Authenticated, but failed to load user session." };
                }

                return { ok: true };
            } catch {
                return { ok: false, error: "Unable to reach POS backend (http://localhost:3000)." };
            }
        },
        [fetchMe]
    );

    const lock = useCallback(() => {
        setIsLocked(true);
    }, []);

    const logout = useCallback(async () => {
        const currentToken = token ?? (typeof window !== "undefined" ? localStorage.getItem("token") : null);
        if (currentToken) {
            try {
                await fetch(`${API_BASE}/users/auth/logout`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${currentToken}` },
                });
            } catch {
                // Ignore network failures during logout
            }
        }
        if (typeof window !== "undefined") {
            localStorage.removeItem("token");
        }
        setUser(null);
        setToken(null);
        setEffectivePermissions(null);
        setIsLocked(true);
    }, [token]);

    const can = useCallback(
        (permission: string) => evaluateClientPermission(effectivePermissions, permission),
        [effectivePermissions]
    );

    const canAll = useCallback(
        (permissions: string[], mode: "all" | "any" = "all") => {
            if (permissions.length === 0) return true;
            if (mode === "any") {
                return permissions.some((p) => evaluateClientPermission(effectivePermissions, p));
            }
            return permissions.every((p) => evaluateClientPermission(effectivePermissions, p));
        },
        [effectivePermissions]
    );

    const value = useMemo<AuthContextValue>(
        () => ({
            user,
            token,
            effectivePermissions,
            isLocked,
            isInitializing,
            login,
            lock,
            logout,
            refreshSession,
            can,
            canAll,
        }),
        [user, token, effectivePermissions, isLocked, isInitializing, login, lock, logout, refreshSession, can, canAll]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if (!ctx) {
        throw new Error("useAuth must be used inside <AuthProvider>");
    }
    return ctx;
}
