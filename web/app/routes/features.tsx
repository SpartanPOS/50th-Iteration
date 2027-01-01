import React, { useEffect, useMemo, useState } from "react";
import { useAuth } from "~/context/auth";
import { useToast } from "~/context/toast";
import {
    BUILTIN_FEATURE_IDS,
    createFeatureInstance,
    deleteFeatureInstance,
    fetchFeatureInstances,
    fetchFeatureManifests,
    fetchSideActionSlots,
    saveSideActionSlots,
    updateFeatureInstance,
    type FeatureInstance,
    type FeatureManifest,
    type FeatureRef,
    type SideActionSlot,
} from "~/features";

type StudioTab = "instances" | "actions";

function formatShortRef(ref: string): string {
    const parts = ref.split(":");
    if (parts.length !== 3) return ref;
    return `${parts[0]}:${parts[1]}:${parts[2].slice(0, 8)}...`;
}

function formatConfigChips(config: Record<string, unknown>): Array<{ label: string; value: string }> {
    return Object.entries(config)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => {
            if (k === "ratePerUnit" || k === "basePrice") {
                return { label: k === "ratePerUnit" ? "rate" : "base", value: `$${Number(v).toFixed(2)}` };
            }
            if (k === "discountPercent" || k === "percent") {
                return { label: "discount", value: `${v}%` };
            }
            return { label: k, value: String(v) };
        });
}

function computeConfigPreview(featureId: string, config: Record<string, unknown>): string | null {
    if (featureId === BUILTIN_FEATURE_IDS.weightPricing) {
        const rate = Number(config.ratePerUnit);
        const unit = typeof config.unit === "string" ? config.unit : "lb";
        if (Number.isFinite(rate) && rate > 0) {
            return `$${rate.toFixed(2)} / ${unit}`;
        }
    }
    if (featureId === BUILTIN_FEATURE_IDS.percentDiscountPrice) {
        const base = Number(config.basePrice);
        const pct = Number(config.discountPercent);
        if (Number.isFinite(base) && Number.isFinite(pct)) {
            const final = Math.round(base * ((100 - pct) / 100) * 100) / 100;
            return `$${final.toFixed(2)} (${pct}% off $${base.toFixed(2)})`;
        }
    }
    if (featureId === BUILTIN_FEATURE_IDS.cartDiscountAction) {
        const pct = Number(config.percent);
        if (Number.isFinite(pct)) {
            return `${pct}% Cart Discount`;
        }
    }
    if (featureId === BUILTIN_FEATURE_IDS.voidCartAction) {
        return config.requireConfirmation === false ? "Instant Void" : "Confirmed Void + Audit Reason";
    }
    return null;
}

export default function FeatureStudio() {
    const { token, can } = useAuth();
    const { pushToast } = useToast();

    const [activeTab, setActiveTab] = useState<StudioTab>("instances");
    const [manifests, setManifests] = useState<FeatureManifest[]>([]);
    const [instances, setInstances] = useState<FeatureInstance[]>([]);
    const [selectedFeatureId, setSelectedFeatureId] = useState<string>("");

    // Instance editor state
    const [editingInstanceId, setEditingInstanceId] = useState<string | null>(null);
    const [instanceName, setInstanceName] = useState("");
    const [instanceConfig, setInstanceConfig] = useState<Record<string, unknown>>({});
    const [rawJsonConfig, setRawJsonConfig] = useState("{}");
    const [savingInstance, setSavingInstance] = useState(false);

    // Side actions layout state
    const [actionSlots, setActionSlots] = useState<SideActionSlot[]>([]);
    const [savingLayout, setSavingLayout] = useState(false);

    const canWrite = can("features:write");
    const canDelete = can("features:delete");

    useEffect(() => {
        if (!token) return;
        let cancelled = false;

        void Promise.all([
            fetchFeatureManifests(),
            fetchFeatureInstances(),
            fetchSideActionSlots(),
        ]).then(([loadedManifests, loadedInstances, loadedActions]) => {
            if (cancelled) return;
            setManifests(loadedManifests);
            setInstances(loadedInstances);
            setActionSlots(loadedActions);
            if (loadedManifests.length > 0 && !selectedFeatureId) {
                const first = loadedManifests[0];
                setSelectedFeatureId(first.id);
                setInstanceConfig({ ...(first.defaultConfig ?? {}) });
                setRawJsonConfig(JSON.stringify(first.defaultConfig ?? {}, null, 2));
            }
        });

        return () => {
            cancelled = true;
        };
    }, [token]);

    const selectedManifest = useMemo(
        () => manifests.find((m) => m.id === selectedFeatureId) ?? null,
        [manifests, selectedFeatureId]
    );

    const priceManifests = useMemo(
        () => manifests.filter((m) => m.kind === "price"),
        [manifests]
    );
    const actionManifests = useMemo(
        () => manifests.filter((m) => m.kind === "action"),
        [manifests]
    );

    const filteredInstances = useMemo(
        () => instances.filter((inst) => inst.featureId === selectedFeatureId),
        [instances, selectedFeatureId]
    );

    const actionRefOptions = useMemo(() => {
        const instOpts = instances
            .filter((inst) => inst.kind === "action")
            .map((inst) => ({
                ref: inst.ref as FeatureRef<"action">,
                label: `${inst.name} (${inst.featureSlug})`,
            }));
        const manifestOpts = actionManifests.map((m) => ({
            ref: m.ref as FeatureRef<"action">,
            label: `${m.name} [default]`,
        }));
        return [...instOpts, ...manifestOpts];
    }, [instances, actionManifests]);

    function selectFeature(manifest: FeatureManifest) {
        setSelectedFeatureId(manifest.id);
        setEditingInstanceId(null);
        setInstanceName("");
        const defaults = { ...(manifest.defaultConfig ?? {}) };
        setInstanceConfig(defaults);
        setRawJsonConfig(JSON.stringify(defaults, null, 2));
    }

    function startNewInstance() {
        if (!selectedManifest) return;
        setEditingInstanceId(null);
        setInstanceName("");
        const defaults = { ...(selectedManifest.defaultConfig ?? {}) };
        setInstanceConfig(defaults);
        setRawJsonConfig(JSON.stringify(defaults, null, 2));
    }

    function startEditInstance(inst: FeatureInstance) {
        setEditingInstanceId(inst.id);
        setInstanceName(inst.name);
        setInstanceConfig({ ...inst.config });
        setRawJsonConfig(JSON.stringify(inst.config, null, 2));
    }

    async function copyRef(ref: string) {
        try {
            await navigator.clipboard.writeText(ref);
            pushToast(`Copied ${ref}`, "info", 2200);
        } catch {
            pushToast(ref, "info", 3500);
        }
    }

    async function handleToggleInstance(inst: FeatureInstance) {
        if (!canWrite) {
            pushToast("Requires 'features:write' permission", "warning");
            return;
        }
        const res = await updateFeatureInstance(inst.id, { enabled: !inst.enabled });
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        setInstances((prev) => prev.map((i) => (i.id === inst.id ? res.data : i)));
        pushToast(`${res.data.name} ${res.data.enabled ? "enabled" : "disabled"}`, "success");
    }

    async function handleDeleteInstance(inst: FeatureInstance) {
        if (!canDelete) {
            pushToast("Requires 'features:delete' permission", "warning");
            return;
        }
        const res = await deleteFeatureInstance(inst.id);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        setInstances((prev) => prev.filter((i) => i.id !== inst.id));
        if (editingInstanceId === inst.id) {
            startNewInstance();
        }
        pushToast(`Deleted instance '${inst.name}'`, "success");
    }

    async function handleSaveInstance(e: React.FormEvent) {
        e.preventDefault();
        if (!selectedManifest) return;
        if (!canWrite) {
            pushToast("Requires 'features:write' permission", "warning");
            return;
        }
        if (!instanceName.trim()) {
            pushToast("Enter an instance name", "warning");
            return;
        }

        const isKnownBuiltin = Object.values(BUILTIN_FEATURE_IDS).includes(
            selectedManifest.id as (typeof BUILTIN_FEATURE_IDS)[keyof typeof BUILTIN_FEATURE_IDS]
        );

        let payloadConfig = instanceConfig;
        if (!isKnownBuiltin) {
            try {
                payloadConfig = JSON.parse(rawJsonConfig) as Record<string, unknown>;
            } catch {
                pushToast("Config JSON is invalid", "error");
                return;
            }
        }

        setSavingInstance(true);
        if (editingInstanceId) {
            const res = await updateFeatureInstance(editingInstanceId, {
                name: instanceName.trim(),
                config: payloadConfig,
            });
            setSavingInstance(false);
            if (!res.ok) {
                pushToast(res.error, "error");
                return;
            }
            setInstances((prev) => prev.map((i) => (i.id === editingInstanceId ? res.data : i)));
            pushToast(`Updated instance '${res.data.name}'`, "success");
            startNewInstance();
        } else {
            const res = await createFeatureInstance({
                featureId: selectedManifest.id,
                name: instanceName.trim(),
                config: payloadConfig,
            });
            setSavingInstance(false);
            if (!res.ok) {
                pushToast(res.error, "error");
                return;
            }
            setInstances((prev) => [...prev, res.data]);
            pushToast(`Created ${res.data.ref}`, "success");
            startNewInstance();
        }
    }

    function addActionSlot() {
        const defaultRef = actionRefOptions[0]?.ref;
        if (!defaultRef) return;
        setActionSlots((prev) => [
            ...prev,
            {
                id: `slot-${Date.now()}`,
                label: "New Action",
                ref: defaultRef,
                order: prev.length,
                variant: "default",
            },
        ]);
    }

    function moveSlot(index: number, direction: -1 | 1) {
        setActionSlots((prev) => {
            const target = index + direction;
            if (target < 0 || target >= prev.length) return prev;
            const copy = [...prev];
            const tmp = copy[index];
            copy[index] = copy[target];
            copy[target] = tmp;
            return copy.map((s, idx) => ({ ...s, order: idx }));
        });
    }

    async function handleSaveActionLayout() {
        if (!canWrite) {
            pushToast("Requires 'features:write' permission", "warning");
            return;
        }
        setSavingLayout(true);
        const normalized = actionSlots.map((slot, idx) => ({ ...slot, order: idx }));
        const res = await saveSideActionSlots(normalized);
        setSavingLayout(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        setActionSlots(res.data);
        pushToast("Saved POS side actions layout", "success");
    }

    const previewLabel = selectedManifest
        ? computeConfigPreview(selectedManifest.id, instanceConfig)
        : null;

    if (!canWrite) {
        return (
            <main className="h-full overflow-y-auto bg-slate-50 px-6 py-12">
                <div className="max-w-lg mx-auto rounded-2xl bg-white border border-slate-200 p-6 shadow-xs space-y-2 text-center">
                    <h1 className="text-lg font-bold text-slate-900">Administrator Access Required</h1>
                    <p className="text-sm text-slate-600">
                        Basic POS feature editing requires the{" "}
                        <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                            features:write
                        </code>{" "}
                        permission.
                    </p>
                </div>
            </main>
        );
    }

    return (
        <main className="h-full overflow-y-auto bg-slate-50 px-6 py-6">
            <div className="max-w-7xl mx-auto space-y-6">
                {/* Page Header + Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                            Feature Editor
                        </h1>
                        <p className="text-sm text-slate-500 mt-0.5">
                            Basic POS editing for installed{" "}
                            <code className="font-mono text-xs bg-slate-200/70 px-1.5 py-0.5 rounded">
                                feat:&lt;kind&gt;:&lt;uuid&gt;
                            </code>{" "}
                            instances &amp; side actions. To install, uninstall, or change backend
                            module settings, use the isolated Backend Module Manager (
                            <code className="font-mono text-xs bg-slate-200/70 px-1.5 py-0.5 rounded">
                                127.0.0.1:3001
                            </code>
                            ).
                        </p>
                    </div>

                    <div className="inline-flex rounded-xl bg-slate-200/80 p-1">
                        <button
                            type="button"
                            onClick={() => setActiveTab("instances")}
                            className={`px-4 py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                                activeTab === "instances"
                                    ? "bg-white text-slate-900 shadow-sm"
                                    : "text-slate-600 hover:text-slate-900"
                            }`}
                        >
                            Feature Instances
                        </button>
                        <button
                            type="button"
                            onClick={() => setActiveTab("actions")}
                            className={`px-4 py-2 rounded-lg text-sm font-semibold transition cursor-pointer ${
                                activeTab === "actions"
                                    ? "bg-white text-slate-900 shadow-sm"
                                    : "text-slate-600 hover:text-slate-900"
                            }`}
                        >
                            Side Actions Layout
                        </button>
                    </div>
                </div>

                {activeTab === "instances" ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                        {/* Left Column: Registered Features */}
                        <div className="lg:col-span-4 space-y-5">
                            <h2 className="text-base font-bold text-slate-900">Registered Features</h2>

                            {/* Price Features */}
                            <div className="space-y-2">
                                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                    Price Features
                                </div>
                                {priceManifests.map((manifest) => {
                                    const active = manifest.id === selectedFeatureId;
                                    return (
                                        <button
                                            key={manifest.id}
                                            type="button"
                                            onClick={() => selectFeature(manifest)}
                                            className={`w-full text-left rounded-xl p-4 border transition cursor-pointer ${
                                                active
                                                    ? "bg-white border-indigo-500 ring-2 ring-indigo-500/20 shadow-sm"
                                                    : "bg-white border-slate-200 hover:border-slate-300"
                                            }`}
                                        >
                                            <div className="font-semibold text-sm text-slate-900">
                                                {manifest.name}
                                            </div>
                                            <div className="text-xs font-mono text-slate-500 mt-0.5">
                                                ({manifest.slug})
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Action Features */}
                            <div className="space-y-2">
                                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                                    Action Features
                                </div>
                                {actionManifests.map((manifest) => {
                                    const active = manifest.id === selectedFeatureId;
                                    return (
                                        <button
                                            key={manifest.id}
                                            type="button"
                                            onClick={() => selectFeature(manifest)}
                                            className={`w-full text-left rounded-xl p-4 border transition cursor-pointer ${
                                                active
                                                    ? "bg-white border-indigo-500 ring-2 ring-indigo-500/20 shadow-sm"
                                                    : "bg-white border-slate-200 hover:border-slate-300"
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="font-semibold text-sm text-slate-900">
                                                    {manifest.name}
                                                </div>
                                                {manifest.requiredPermissions.length > 0 && (
                                                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                                                        {manifest.requiredPermissions.join(", ")}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-xs font-mono text-slate-500 mt-0.5">
                                                ({manifest.slug})
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Right Column: Instances List + Inline Config Form */}
                        <div className="lg:col-span-8 space-y-5">
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <h2 className="text-base font-bold text-slate-900">
                                        {selectedManifest
                                            ? `${selectedManifest.name} Instances`
                                            : "Select a Feature"}
                                    </h2>
                                    {selectedManifest && (
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            {selectedManifest.description}
                                        </p>
                                    )}
                                </div>
                                {canWrite && selectedManifest && (
                                    <button
                                        type="button"
                                        onClick={startNewInstance}
                                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm transition cursor-pointer"
                                    >
                                        + New Instance
                                    </button>
                                )}
                            </div>

                            {/* Instances Cards */}
                            <div className="space-y-3">
                                {filteredInstances.length === 0 ? (
                                    <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center">
                                        <p className="text-sm font-medium text-slate-600">
                                            No configured instances yet for this feature.
                                        </p>
                                        <p className="text-xs text-slate-400 mt-1">
                                            Create an instance below to generate a reusable{" "}
                                            <code className="font-mono">feat:{selectedManifest?.kind ?? "price"}:&lt;uuid&gt;</code>{" "}
                                            reference.
                                        </p>
                                    </div>
                                ) : (
                                    filteredInstances.map((inst, index) => (
                                        <div
                                            key={inst.id}
                                            className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-4"
                                        >
                                            <div className="flex items-start gap-3 min-w-0">
                                                <span className="text-xs font-bold text-slate-400 mt-1 w-4">
                                                    {index + 1}
                                                </span>
                                                <div className="min-w-0">
                                                    <div className="font-semibold text-sm text-slate-900">
                                                        {inst.name}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => void copyRef(inst.ref)}
                                                        title={`Click to copy ${inst.ref}`}
                                                        className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-mono text-slate-700 transition cursor-pointer"
                                                    >
                                                        <span>{formatShortRef(inst.ref)}</span>
                                                        <span className="text-[10px] text-slate-500">Copy</span>
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex flex-wrap items-center gap-2">
                                                {formatConfigChips(inst.config).map((chip) => (
                                                    <span
                                                        key={chip.label}
                                                        className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                                                    >
                                                        {chip.label}: <strong>{chip.value}</strong>
                                                    </span>
                                                ))}
                                            </div>

                                            <div className="flex items-center gap-2.5">
                                                <button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={inst.enabled}
                                                    onClick={() => void handleToggleInstance(inst)}
                                                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition cursor-pointer ${
                                                        inst.enabled ? "bg-emerald-500" : "bg-slate-300"
                                                    }`}
                                                    title={inst.enabled ? "Enabled" : "Disabled"}
                                                >
                                                    <span
                                                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                                                            inst.enabled ? "translate-x-6" : "translate-x-1"
                                                        }`}
                                                    />
                                                </button>
                                                {canWrite && (
                                                    <button
                                                        type="button"
                                                        onClick={() => startEditInstance(inst)}
                                                        className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                                                    >
                                                        Edit
                                                    </button>
                                                )}
                                                {canDelete && (
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleDeleteInstance(inst)}
                                                        className="px-2.5 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 text-xs font-medium text-rose-700 cursor-pointer"
                                                    >
                                                        Delete
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>

                            {/* Configure Instance Form Card */}
                            {selectedManifest && (
                                <form
                                    onSubmit={(e) => void handleSaveInstance(e)}
                                    className="rounded-2xl bg-white border border-slate-200 p-5 shadow-xs space-y-4"
                                >
                                    <div className="flex items-center justify-between">
                                        <h3 className="text-base font-bold text-slate-900">
                                            {editingInstanceId
                                                ? "Edit Configured Instance"
                                                : `Configure New ${selectedManifest.name} Instance`}
                                        </h3>
                                        {editingInstanceId && (
                                            <button
                                                type="button"
                                                onClick={startNewInstance}
                                                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                                            >
                                                Cancel Edit
                                            </button>
                                        )}
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                        <div className="md:col-span-1">
                                            <label className="block text-xs font-medium text-slate-700 mb-1">
                                                Instance Name
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                placeholder="e.g. Apples ($2.49/lb)"
                                                value={instanceName}
                                                onChange={(e) => setInstanceName(e.target.value)}
                                                disabled={!canWrite}
                                                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-100"
                                            />
                                        </div>

                                        {selectedManifest.id === BUILTIN_FEATURE_IDS.weightPricing && (
                                            <>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Rate per unit ($)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        step="0.01"
                                                        min="0.01"
                                                        required
                                                        value={String(instanceConfig.ratePerUnit ?? "")}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                ratePerUnit: parseFloat(e.target.value) || 0,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Unit
                                                    </label>
                                                    <select
                                                        value={String(instanceConfig.unit ?? "lb")}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                unit: e.target.value,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:border-indigo-500"
                                                    >
                                                        <option value="lb">lb</option>
                                                        <option value="oz">oz</option>
                                                        <option value="kg">kg</option>
                                                    </select>
                                                </div>
                                            </>
                                        )}

                                        {selectedManifest.id === BUILTIN_FEATURE_IDS.percentDiscountPrice && (
                                            <>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Base Price ($)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        step="0.01"
                                                        min="0"
                                                        required
                                                        value={String(instanceConfig.basePrice ?? "")}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                basePrice: parseFloat(e.target.value) || 0,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Discount (%)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        step="1"
                                                        min="0"
                                                        max="100"
                                                        required
                                                        value={String(instanceConfig.discountPercent ?? "")}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                discountPercent: parseFloat(e.target.value) || 0,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500"
                                                    />
                                                </div>
                                            </>
                                        )}

                                        {selectedManifest.id === BUILTIN_FEATURE_IDS.cartDiscountAction && (
                                            <>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Discount Percent (%)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        step="1"
                                                        min="0"
                                                        max="100"
                                                        required
                                                        value={String(instanceConfig.percent ?? 10)}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                percent: parseFloat(e.target.value) || 0,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Receipt Label
                                                    </label>
                                                    <input
                                                        type="text"
                                                        placeholder="e.g. VIP 15% Off"
                                                        value={String(instanceConfig.label ?? "")}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                label: e.target.value,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500"
                                                    />
                                                </div>
                                            </>
                                        )}

                                        {selectedManifest.id === BUILTIN_FEATURE_IDS.voidCartAction && (
                                            <>
                                                <div className="flex items-center gap-2 pt-5">
                                                    <input
                                                        id="void-confirm-check"
                                                        type="checkbox"
                                                        checked={instanceConfig.requireConfirmation !== false}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                requireConfirmation: e.target.checked,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="rounded border-slate-300"
                                                    />
                                                    <label htmlFor="void-confirm-check" className="text-xs font-medium text-slate-700">
                                                        Require confirmation modal
                                                    </label>
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                                        Default Audit Reason
                                                    </label>
                                                    <input
                                                        type="text"
                                                        placeholder="Operator voided cart"
                                                        value={String(instanceConfig.reason ?? "")}
                                                        onChange={(e) =>
                                                            setInstanceConfig((prev) => ({
                                                                ...prev,
                                                                reason: e.target.value,
                                                            }))
                                                        }
                                                        disabled={!canWrite}
                                                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-indigo-500"
                                                    />
                                                </div>
                                            </>
                                        )}

                                        {!Object.values(BUILTIN_FEATURE_IDS).includes(
                                            selectedManifest.id as (typeof BUILTIN_FEATURE_IDS)[keyof typeof BUILTIN_FEATURE_IDS]
                                        ) && (
                                            <div className="md:col-span-2">
                                                <label className="block text-xs font-medium text-slate-700 mb-1">
                                                    Config JSON
                                                </label>
                                                <textarea
                                                    rows={3}
                                                    value={rawJsonConfig}
                                                    onChange={(e) => setRawJsonConfig(e.target.value)}
                                                    disabled={!canWrite}
                                                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                                                />
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                                        <div>
                                            {previewLabel && (
                                                <span className="inline-flex items-center px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300/70 text-xs font-semibold">
                                                    Preview: {previewLabel}
                                                </span>
                                            )}
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={!canWrite || savingInstance}
                                            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold shadow-sm transition cursor-pointer"
                                        >
                                            {savingInstance
                                                ? "Saving..."
                                                : editingInstanceId
                                                    ? "Update Instance"
                                                    : "Save Instance"}
                                        </button>
                                    </div>
                                </form>
                            )}
                        </div>
                    </div>
                ) : (
                    /* Tab 2: Side Actions Layout Builder */
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                        <div className="lg:col-span-8 space-y-4">
                            <div className="flex items-center justify-between">
                                <div>
                                    <h2 className="text-base font-bold text-slate-900">
                                        POS Side Actions Buttons
                                    </h2>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Bind each button in the POS register dock to a{" "}
                                        <code className="font-mono">feat:action:&lt;uuid&gt;</code> module or instance.
                                    </p>
                                </div>
                                {canWrite && (
                                    <button
                                        type="button"
                                        onClick={addActionSlot}
                                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
                                    >
                                        + Add Button
                                    </button>
                                )}
                            </div>

                            <div className="space-y-3">
                                {actionSlots.map((slot, index) => (
                                    <div
                                        key={slot.id}
                                        className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
                                    >
                                        <div className="md:col-span-3">
                                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                                Button Label
                                            </label>
                                            <input
                                                type="text"
                                                value={slot.label}
                                                disabled={!canWrite}
                                                onChange={(e) =>
                                                    setActionSlots((prev) =>
                                                        prev.map((s, idx) =>
                                                            idx === index
                                                                ? { ...s, label: e.target.value }
                                                                : s
                                                        )
                                                    )
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                                            />
                                        </div>

                                        <div className="md:col-span-5">
                                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                                Action Feature Ref
                                            </label>
                                            <select
                                                value={slot.ref}
                                                disabled={!canWrite}
                                                onChange={(e) =>
                                                    setActionSlots((prev) =>
                                                        prev.map((s, idx) =>
                                                            idx === index
                                                                ? { ...s, ref: e.target.value as FeatureRef<"action"> }
                                                                : s
                                                        )
                                                    )
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                                            >
                                                {actionRefOptions.map((opt) => (
                                                    <option key={opt.ref} value={opt.ref}>
                                                        {opt.label}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        <div className="md:col-span-2">
                                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                                Style
                                            </label>
                                            <select
                                                value={slot.variant ?? "default"}
                                                disabled={!canWrite}
                                                onChange={(e) =>
                                                    setActionSlots((prev) =>
                                                        prev.map((s, idx) =>
                                                            idx === index
                                                                ? {
                                                                      ...s,
                                                                      variant: e.target.value as SideActionSlot["variant"],
                                                                  }
                                                                : s
                                                        )
                                                    )
                                                }
                                                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                                            >
                                                <option value="default">Default</option>
                                                <option value="primary">Primary</option>
                                                <option value="danger">Danger</option>
                                            </select>
                                        </div>

                                        <div className="md:col-span-2 flex items-center justify-end gap-1">
                                            <button
                                                type="button"
                                                disabled={!canWrite || index === 0}
                                                onClick={() => moveSlot(index, -1)}
                                                className="px-2 py-2 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 text-xs cursor-pointer"
                                                title="Move up"
                                            >
                                                ↑
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!canWrite || index === actionSlots.length - 1}
                                                onClick={() => moveSlot(index, 1)}
                                                className="px-2 py-2 rounded-lg border border-slate-200 hover:bg-slate-100 disabled:opacity-40 text-xs cursor-pointer"
                                                title="Move down"
                                            >
                                                ↓
                                            </button>
                                            <button
                                                type="button"
                                                disabled={!canWrite}
                                                onClick={() =>
                                                    setActionSlots((prev) =>
                                                        prev.filter((_, idx) => idx !== index)
                                                    )
                                                }
                                                className="px-2 py-2 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 disabled:opacity-40 text-xs cursor-pointer"
                                                title="Remove button"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {canWrite && (
                                <div className="flex justify-end">
                                    <button
                                        type="button"
                                        disabled={savingLayout}
                                        onClick={() => void handleSaveActionLayout()}
                                        className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold shadow-sm cursor-pointer"
                                    >
                                        {savingLayout ? "Saving Layout..." : "Save Side Actions Layout"}
                                    </button>
                                </div>
                            )}
                        </div>

                        {/* Live POS Actions Dock Preview */}
                        <div className="lg:col-span-4">
                            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 text-slate-100 space-y-3 shadow-lg">
                                <div className="flex items-center justify-between">
                                    <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                                        Live POS Dock Preview
                                    </span>
                                    <span className="text-[11px] font-mono text-slate-500">
                                        {actionSlots.length} buttons
                                    </span>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    {actionSlots.map((slot) => (
                                        <div
                                            key={slot.id}
                                            className={`px-3 py-2.5 rounded-xl border text-xs font-semibold text-center truncate ${
                                                slot.variant === "primary"
                                                    ? "bg-indigo-500/15 border-indigo-400/60 text-indigo-100"
                                                    : slot.variant === "danger"
                                                        ? "bg-rose-500/15 border-rose-500/70 text-rose-100"
                                                        : "bg-slate-800 border-slate-700 text-slate-100"
                                            }`}
                                        >
                                            {slot.label}
                                        </div>
                                    ))}
                                </div>
                                <div className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-center font-bold text-xs">
                                    Pay Now — $0.00
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </main>
    );
}
