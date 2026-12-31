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

export async function createFeatureInstance(input: {
    featureId: string;
    name: string;
    config: Record<string, unknown>;
    enabled?: boolean;
}): Promise<{ ok: true; data: FeatureInstance } | { ok: false; error: string }> {
    const res = await fetch(`${API_BASE}/features/instances`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
        },
        body: JSON.stringify(input),
    });
    const json = (await res.json().catch(() => ({}))) as {
        data?: FeatureInstance;
        error?: string;
    };
    if (!res.ok || !json.data) {
        return { ok: false, error: json.error ?? `Failed to create instance (${res.status})` };
    }
    return { ok: true, data: json.data };
}

export async function updateFeatureInstance(
    id: string,
    patch: {
        name?: string;
        config?: Record<string, unknown>;
        enabled?: boolean;
    }
): Promise<{ ok: true; data: FeatureInstance } | { ok: false; error: string }> {
    const res = await fetch(`${API_BASE}/features/instances/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
        },
        body: JSON.stringify(patch),
    });
    const json = (await res.json().catch(() => ({}))) as {
        data?: FeatureInstance;
        error?: string;
    };
    if (!res.ok || !json.data) {
        return { ok: false, error: json.error ?? `Failed to update instance (${res.status})` };
    }
    return { ok: true, data: json.data };
}

export async function deleteFeatureInstance(
    id: string
): Promise<{ ok: true } | { ok: false; error: string }> {
    const res = await fetch(`${API_BASE}/features/instances/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
    });
    if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: json.error ?? `Failed to delete instance (${res.status})` };
    }
    return { ok: true };
}

export async function fetchSideActionSlots(): Promise<SideActionSlot[]> {
    const res = await fetch(`${API_BASE}/features/actions`, {
        headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: SideActionSlot[] };
    return Array.isArray(json.data) ? json.data : [];
}

export async function saveSideActionSlots(
    slots: SideActionSlot[]
): Promise<{ ok: true; data: SideActionSlot[] } | { ok: false; error: string }> {
    const res = await fetch(`${API_BASE}/features/actions`, {
        method: "PUT",
        headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
        },
        body: JSON.stringify(slots),
    });
    const json = (await res.json().catch(() => ({}))) as {
        data?: SideActionSlot[];
        error?: string;
    };
    if (!res.ok || !json.data) {
        return { ok: false, error: json.error ?? `Failed to save action layout (${res.status})` };
    }
    return { ok: true, data: json.data };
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
