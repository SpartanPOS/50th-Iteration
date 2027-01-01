import type {
    AuthUser,
    EffectivePermissions,
    FeatureInstance,
    ModuleStats,
    ModuleSummary,
} from "./types";

const TOKEN_STORAGE_KEY = "spartan_admin_token";

export function getStoredAdminToken(): string | null {
    if (typeof window === "undefined") return null;
    return sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredAdminToken(token: string | null): void {
    if (typeof window === "undefined") return;
    if (token) {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
    const token = getStoredAdminToken();
    return {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extra,
    };
}

export interface ApiErrorDetails {
    error: string;
    code?: string;
    status: number;
    details?: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; data: T } | ({ ok: false } & ApiErrorDetails);

async function parseResponse<T>(res: Response): Promise<ApiResult<T>> {
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
        return {
            ok: false,
            status: res.status,
            error:
                typeof json.error === "string"
                    ? json.error
                    : `Request failed with status ${res.status}`,
            code: typeof json.code === "string" ? json.code : undefined,
            details:
                json.details && typeof json.details === "object"
                    ? (json.details as Record<string, unknown>)
                    : undefined,
        };
    }
    return { ok: true, data: json as T };
}

export async function loginAdmin(
    username: string,
    password: string
): Promise<ApiResult<{ token: string }>> {
    try {
        const res = await fetch("/api/users/auth/token", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: username.trim(), password }),
        });
        return parseResponse<{ token: string }>(res);
    } catch {
        return {
            ok: false,
            status: 0,
            error: "Unable to reach Module Manager API. Ensure the backend server is running.",
        };
    }
}

export async function fetchCurrentAdmin(
    explicitToken?: string
): Promise<ApiResult<{ user: AuthUser; effectivePermissions: EffectivePermissions }>> {
    try {
        const token = explicitToken ?? getStoredAdminToken();
        const res = await fetch("/api/users/auth/me", {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        return parseResponse<{ user: AuthUser; effectivePermissions: EffectivePermissions }>(res);
    } catch {
        return {
            ok: false,
            status: 0,
            error: "Unable to reach Module Manager API.",
        };
    }
}

export async function logoutAdmin(): Promise<void> {
    const token = getStoredAdminToken();
    if (token) {
        await fetch("/api/users/auth/logout", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
        }).catch(() => undefined);
    }
    setStoredAdminToken(null);
}

export async function fetchModules(): Promise<
    ApiResult<{ data: ModuleSummary[]; stats: ModuleStats }>
> {
    const res = await fetch("/api/modules", { headers: authHeaders() });
    return parseResponse<{ data: ModuleSummary[]; stats: ModuleStats }>(res);
}

export async function fetchModuleDetail(
    moduleId: string
): Promise<ApiResult<{ data: ModuleSummary; instances: FeatureInstance[] }>> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}`, {
        headers: authHeaders(),
    });
    return parseResponse<{ data: ModuleSummary; instances: FeatureInstance[] }>(res);
}

export async function rescanModules(): Promise<ApiResult<{ data: ModuleSummary[] }>> {
    const res = await fetch("/api/modules/rescan", {
        method: "POST",
        headers: authHeaders(),
    });
    return parseResponse<{ data: ModuleSummary[] }>(res);
}

export async function installModule(
    moduleId: string,
    payload?: { enabled?: boolean; settings?: Record<string, unknown> }
): Promise<ApiResult<{ data: ModuleSummary }>> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}/install`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload ?? {}),
    });
    return parseResponse<{ data: ModuleSummary }>(res);
}

export async function uninstallModule(
    moduleId: string,
    payload?: { force?: boolean; deleteInstances?: boolean }
): Promise<ApiResult<{ data: ModuleSummary }>> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}/uninstall`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload ?? {}),
    });
    return parseResponse<{ data: ModuleSummary }>(res);
}

export async function toggleModuleEnabled(
    moduleId: string,
    enabled: boolean
): Promise<ApiResult<{ data: ModuleSummary }>> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}/enabled`, {
        method: "PUT",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ enabled }),
    });
    return parseResponse<{ data: ModuleSummary }>(res);
}

export async function updateModuleSettings(
    moduleId: string,
    settings: Record<string, unknown>
): Promise<ApiResult<{ data: ModuleSummary }>> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}/settings`, {
        method: "PUT",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ settings }),
    });
    return parseResponse<{ data: ModuleSummary }>(res);
}

export async function resetModuleSettings(
    moduleId: string
): Promise<ApiResult<{ data: ModuleSummary }>> {
    const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}/settings/reset`, {
        method: "POST",
        headers: authHeaders(),
    });
    return parseResponse<{ data: ModuleSummary }>(res);
}

export async function createFeatureInstance(payload: {
    featureId: string;
    name: string;
    config: Record<string, unknown>;
    enabled?: boolean;
}): Promise<ApiResult<{ data: FeatureInstance }>> {
    const res = await fetch("/api/features/instances", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
    });
    return parseResponse<{ data: FeatureInstance }>(res);
}

export async function updateFeatureInstance(
    id: string,
    patch: { name?: string; config?: Record<string, unknown>; enabled?: boolean }
): Promise<ApiResult<{ data: FeatureInstance }>> {
    const res = await fetch(`/api/features/instances/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(patch),
    });
    return parseResponse<{ data: FeatureInstance }>(res);
}

export async function deleteFeatureInstance(id: string): Promise<ApiResult<{ success: boolean }>> {
    const res = await fetch(`/api/features/instances/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: authHeaders(),
    });
    return parseResponse<{ success: boolean }>(res);
}
