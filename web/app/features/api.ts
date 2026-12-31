import type {
    DispatchOutcome,
    FeatureInstance,
    FeatureKind,
    FeatureManifest,
    FeatureRef,
    SideActionSlot,
} from "./contracts";

const API_BASE = "http://localhost:3000";

export function getAuthHeaders(): Record<string, string> {
    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchFeatureManifests(kind?: FeatureKind): Promise<FeatureManifest[]> {
    const query = kind ? `?kind=${encodeURIComponent(kind)}` : "";
    const res = await fetch(`${API_BASE}/features${query}`, {
        headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: FeatureManifest[] };
    return Array.isArray(json.data) ? json.data : [];
}

export async function fetchFeatureInstances(kind?: FeatureKind): Promise<FeatureInstance[]> {
    const query = kind ? `?kind=${encodeURIComponent(kind)}` : "";
    const res = await fetch(`${API_BASE}/features/instances${query}`, {
        headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: FeatureInstance[] };
    return Array.isArray(json.data) ? json.data : [];
}

export async function fetchSideActionSlots(): Promise<SideActionSlot[]> {
    const res = await fetch(`${API_BASE}/features/actions`, {
        headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: SideActionSlot[] };
    return Array.isArray(json.data) ? json.data : [];
}

export async function dispatchBackendFeature<TResult = unknown>(params: {
    ref: FeatureRef;
    expectedKind?: FeatureKind;
    context?: Record<string, unknown>;
    input?: Record<string, unknown>;
}): Promise<{ ok: true; data: DispatchOutcome<TResult> } | { ok: false; error: string; status: number }> {
    const res = await fetch(`${API_BASE}/features/dispatch`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
        },
        body: JSON.stringify(params),
    });

    const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        data?: DispatchOutcome<TResult>;
        error?: string;
    };

    if (!res.ok || !json.data) {
        return {
            ok: false,
            error: json.error ?? `Feature dispatch failed (${res.status})`,
            status: res.status,
        };
    }

    return { ok: true, data: json.data };
}
