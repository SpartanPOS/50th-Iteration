import React, { useEffect, useMemo, useState } from "react";
import {
    createFeatureInstance,
    deleteFeatureInstance,
    installModule,
    resetModuleSettings,
    toggleModuleEnabled,
    uninstallModule,
    updateFeatureInstance,
    updateModuleSettings,
} from "../api";
import { useAdminAuth } from "../context/auth";
import { useToast } from "../context/toast";
import type { FeatureInstance, ModuleSummary, PublicFeatureManifest } from "../types";
import { SchemaForm } from "./SchemaForm";
import { UninstallModal } from "./UninstallModal";

interface ModuleDetailPanelProps {
    module: ModuleSummary;
    instances: FeatureInstance[];
    loadingInstances: boolean;
    onModuleUpdated: (updated: ModuleSummary) => void;
    onInstancesChanged: () => void;
}

type DetailTab = "settings" | "features";

export function ModuleDetailPanel({
    module,
    instances,
    loadingInstances,
    onModuleUpdated,
    onInstancesChanged,
}: ModuleDetailPanelProps) {
    const { can } = useAdminAuth();
    const { pushToast } = useToast();

    const [activeTab, setActiveTab] = useState<DetailTab>("settings");
    const [draftSettings, setDraftSettings] = useState<Record<string, unknown>>(module.settings);
    const [savingSettings, setSavingSettings] = useState(false);
    const [lifecycleBusy, setLifecycleBusy] = useState(false);
    const [showUninstallModal, setShowUninstallModal] = useState(false);

    // Quick feature instance creation state
    const [creatingForFeature, setCreatingForFeature] = useState<PublicFeatureManifest | null>(null);
    const [newInstanceName, setNewInstanceName] = useState("");
    const [newInstanceConfig, setNewInstanceConfig] = useState<Record<string, unknown>>({});
    const [creatingInstance, setCreatingInstance] = useState(false);

    useEffect(() => {
        setDraftSettings({ ...module.settings });
        setCreatingForFeature(null);
        setNewInstanceName("");
        setShowUninstallModal(false);
    }, [module.id, module.updatedAt]);

    const isDirty = useMemo(
        () => JSON.stringify(draftSettings) !== JSON.stringify(module.settings),
        [draftSettings, module.settings]
    );

    const canInstall = can("modules:install");
    const canConfigure = can("modules:configure");
    const canUninstall = can("modules:uninstall");
    const canWriteInstances = can("features:write");
    const canDeleteInstances = can("features:delete");

    async function handleInstall() {
        setLifecycleBusy(true);
        const res = await installModule(module.id, {
            enabled: true,
            settings: draftSettings,
        });
        setLifecycleBusy(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        onModuleUpdated(res.data.data);
        onInstancesChanged();
        pushToast(`Installed '${res.data.data.name}'`, "success");
    }

    async function handleToggleEnabled() {
        setLifecycleBusy(true);
        const res = await toggleModuleEnabled(module.id, !module.enabled);
        setLifecycleBusy(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        onModuleUpdated(res.data.data);
        pushToast(
            `${res.data.data.name} ${res.data.data.enabled ? "enabled" : "disabled"}`,
            "success"
        );
    }

    async function handleConfirmUninstall(opts: { force: boolean; deleteInstances: boolean }) {
        setLifecycleBusy(true);
        const res = await uninstallModule(module.id, opts);
        setLifecycleBusy(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        setShowUninstallModal(false);
        onModuleUpdated(res.data.data);
        onInstancesChanged();
        pushToast(`Uninstalled '${res.data.data.name}'`, "info");
    }

    async function handleSaveSettings(e: React.FormEvent) {
        e.preventDefault();
        setSavingSettings(true);
        const res = await updateModuleSettings(module.id, draftSettings);
        setSavingSettings(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        onModuleUpdated(res.data.data);
        setDraftSettings({ ...res.data.data.settings });
        pushToast(`Saved settings for '${res.data.data.name}'`, "success");
    }

    async function handleResetSettings() {
        setSavingSettings(true);
        const res = await resetModuleSettings(module.id);
        setSavingSettings(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        onModuleUpdated(res.data.data);
        setDraftSettings({ ...res.data.data.settings });
        pushToast(`Reset '${res.data.data.name}' settings to defaults`, "info");
    }

    function openCreateInstance(feat: PublicFeatureManifest) {
        setCreatingForFeature(feat);
        setNewInstanceName("");
        setNewInstanceConfig({ ...(feat.defaultConfig ?? module.settings ?? {}) });
    }

    async function handleCreateInstance(e: React.FormEvent) {
        e.preventDefault();
        if (!creatingForFeature || !newInstanceName.trim()) return;
        setCreatingInstance(true);
        const res = await createFeatureInstance({
            featureId: creatingForFeature.id,
            name: newInstanceName.trim(),
            config: newInstanceConfig,
        });
        setCreatingInstance(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        setCreatingForFeature(null);
        setNewInstanceName("");
        onInstancesChanged();
        pushToast(`Created instance '${res.data.data.name}'`, "success");
    }

    async function handleToggleInstance(inst: FeatureInstance) {
        const res = await updateFeatureInstance(inst.id, { enabled: !inst.enabled });
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        onInstancesChanged();
        pushToast(
            `Instance '${res.data.data.name}' ${res.data.data.enabled ? "enabled" : "disabled"}`,
            "success"
        );
    }

    async function handleDeleteInstance(inst: FeatureInstance) {
        const res = await deleteFeatureInstance(inst.id);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        onInstancesChanged();
        pushToast(`Deleted instance '${inst.name}'`, "info");
    }

    async function copyText(text: string) {
        try {
            await navigator.clipboard.writeText(text);
            pushToast(`Copied ${text}`, "info", 2000);
        } catch {
            pushToast(text, "info", 3000);
        }
    }

    return (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
            {/* Header Section */}
            <div className="p-6 border-b border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="text-xl font-bold text-white">{module.name}</h2>
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-xs font-mono">
                                v{module.version}
                            </span>
                            <span
                                className={`px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                                    module.source === "builtin"
                                        ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                                        : "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                                }`}
                            >
                                {module.source === "builtin" ? "Built-in Module" : "Spartan Module"}
                            </span>
                        </div>
                        <p className="text-xs font-mono text-slate-400">
                            ID: {module.id}
                            {module.directory ? `  •  backend/spartan_modules/${module.directory}` : ""}
                            {module.author ? `  •  by ${module.author}` : ""}
                        </p>
                        <p className="text-sm text-slate-300 leading-relaxed pt-1">
                            {module.description}
                        </p>
                    </div>

                    {/* Lifecycle Actions */}
                    <div className="flex items-center gap-2.5 shrink-0">
                        {!module.installed ? (
                            <button
                                type="button"
                                disabled={!canInstall || lifecycleBusy || Boolean(module.loadError)}
                                onClick={() => void handleInstall()}
                                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-semibold text-white transition cursor-pointer"
                            >
                                {lifecycleBusy ? "Installing..." : "Install Module"}
                            </button>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={module.enabled}
                                    disabled={!canConfigure || lifecycleBusy}
                                    onClick={() => void handleToggleEnabled()}
                                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                                        module.enabled
                                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/20"
                                            : "bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/20"
                                    }`}
                                >
                                    <span
                                        className={`w-2 h-2 rounded-full ${
                                            module.enabled ? "bg-emerald-400" : "bg-amber-400"
                                        }`}
                                    />
                                    {module.enabled ? "Enabled" : "Disabled"}
                                </button>
                                {canUninstall && (
                                    <button
                                        type="button"
                                        disabled={lifecycleBusy}
                                        onClick={() => setShowUninstallModal(true)}
                                        className="px-3.5 py-2 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 transition cursor-pointer disabled:opacity-50"
                                    >
                                        Uninstall
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {module.tags.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {module.tags.map((tag) => (
                            <span
                                key={tag}
                                className="px-2 py-0.5 rounded-md bg-slate-800/80 border border-slate-700/80 text-[11px] text-slate-300"
                            >
                                #{tag}
                            </span>
                        ))}
                    </div>
                )}

                {module.loadError && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 text-sm text-rose-200 space-y-1">
                        <div className="font-semibold">Module Load Error</div>
                        <p className="text-xs font-mono text-rose-300/90 break-words">
                            {module.loadError}
                        </p>
                    </div>
                )}
            </div>

            {/* Sub-tabs */}
            <div className="flex items-center gap-1 px-6 pt-3 border-b border-slate-800 bg-slate-950/30">
                <button
                    type="button"
                    onClick={() => setActiveTab("settings")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
                        activeTab === "settings"
                            ? "border-indigo-500 text-white"
                            : "border-transparent text-slate-400 hover:text-slate-200"
                    }`}
                >
                    Module Settings
                    {isDirty && (
                        <span className="ml-2 inline-block w-2 h-2 rounded-full bg-amber-400" />
                    )}
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab("features")}
                    className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition cursor-pointer ${
                        activeTab === "features"
                            ? "border-indigo-500 text-white"
                            : "border-transparent text-slate-400 hover:text-slate-200"
                    }`}
                >
                    Features &amp; Instances ({module.features.length} / {instances.length})
                </button>
            </div>

            {/* Tab Content */}
            <div className="p-6">
                {activeTab === "settings" ? (
                    <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-5">
                        <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/20 px-4 py-3 text-xs text-indigo-200/90">
                            Module settings validate against the module&apos;s backend Zod schema
                            and immediately update live default values for direct feature dispatches
                            and newly created instances.
                        </div>

                        <SchemaForm
                            schema={module.settingsJsonSchema}
                            value={draftSettings}
                            onChange={setDraftSettings}
                            disabled={!canConfigure || Boolean(module.loadError)}
                        />

                        {canConfigure && !module.loadError && (
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800">
                                <button
                                    type="button"
                                    disabled={savingSettings}
                                    onClick={() => void handleResetSettings()}
                                    className="px-3.5 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-xs font-medium text-slate-300 transition cursor-pointer disabled:opacity-50"
                                >
                                    Reset to Defaults
                                </button>

                                <div className="flex items-center gap-3">
                                    {isDirty && (
                                        <span className="text-xs text-amber-300">
                                            Unsaved changes
                                        </span>
                                    )}
                                    <button
                                        type="submit"
                                        disabled={savingSettings || !isDirty}
                                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-sm font-semibold text-white transition cursor-pointer"
                                    >
                                        {savingSettings ? "Saving..." : "Save Settings"}
                                    </button>
                                </div>
                            </div>
                        )}
                    </form>
                ) : (
                    <div className="space-y-6">
                        {/* Exported Features */}
                        <div className="space-y-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Exported Backend Features ({module.features.length})
                            </h3>
                            {module.features.length === 0 ? (
                                <p className="text-sm text-slate-500">
                                    No features exported by this module.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    {module.features.map((feat) => (
                                        <div
                                            key={feat.id}
                                            className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-2.5"
                                        >
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <span className="font-semibold text-sm text-white">
                                                            {feat.name}
                                                        </span>
                                                        <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] font-semibold uppercase text-indigo-300">
                                                            {feat.kind}
                                                        </span>
                                                    </div>
                                                    <p className="text-xs text-slate-400 mt-0.5">
                                                        {feat.description}
                                                    </p>
                                                </div>

                                                {module.installed && canWriteInstances && (
                                                    <button
                                                        type="button"
                                                        onClick={() => openCreateInstance(feat)}
                                                        className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-xs font-medium text-indigo-200 cursor-pointer"
                                                    >
                                                        + New Instance
                                                    </button>
                                                )}
                                            </div>

                                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                                <button
                                                    type="button"
                                                    onClick={() => void copyText(feat.ref)}
                                                    title="Copy feature reference"
                                                    className="px-2 py-1 rounded-md bg-slate-900 border border-slate-700 font-mono text-slate-300 hover:border-indigo-500 cursor-pointer"
                                                >
                                                    {feat.ref}
                                                </button>
                                                <span className="px-2 py-1 rounded-md bg-slate-900 border border-slate-800 text-slate-400">
                                                    Exports: {feat.exportNames.join(", ")}
                                                </span>
                                                {feat.requiredPermissions.length > 0 && (
                                                    <span className="px-2 py-1 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300">
                                                        RBAC: {feat.requiredPermissions.join(", ")}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Quick Create Instance Form */}
                        {creatingForFeature && (
                            <form
                                onSubmit={(e) => void handleCreateInstance(e)}
                                className="rounded-xl bg-slate-950 border border-indigo-500/40 p-5 space-y-4"
                            >
                                <div className="flex items-center justify-between">
                                    <h4 className="text-sm font-semibold text-white">
                                        New Instance for {creatingForFeature.name}
                                    </h4>
                                    <button
                                        type="button"
                                        onClick={() => setCreatingForFeature(null)}
                                        className="text-xs text-slate-400 hover:text-white cursor-pointer"
                                    >
                                        Cancel
                                    </button>
                                </div>

                                <div>
                                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                                        Instance Name
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        maxLength={100}
                                        value={newInstanceName}
                                        onChange={(e) => setNewInstanceName(e.target.value)}
                                        placeholder="e.g. Organic Apples ($3.49/lb)"
                                        className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                                    />
                                </div>

                                <SchemaForm
                                    schema={creatingForFeature.configJsonSchema}
                                    value={newInstanceConfig}
                                    onChange={setNewInstanceConfig}
                                />

                                <div className="flex justify-end gap-2">
                                    <button
                                        type="submit"
                                        disabled={creatingInstance}
                                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                                    >
                                        {creatingInstance ? "Creating..." : "Create Instance"}
                                    </button>
                                </div>
                            </form>
                        )}

                        {/* Configured Instances */}
                        <div className="space-y-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                                Configured Instances ({instances.length})
                            </h3>
                            {loadingInstances ? (
                                <p className="text-xs text-slate-500">Loading instances...</p>
                            ) : instances.length === 0 ? (
                                <div className="rounded-xl bg-slate-950/50 border border-slate-800 p-4 text-xs text-slate-400">
                                    No custom instances created yet. POS items and side actions can
                                    still dispatch the module&apos;s default feature reference using
                                    its Module Settings.
                                </div>
                            ) : (
                                <div className="space-y-2.5">
                                    {instances.map((inst) => (
                                        <div
                                            key={inst.id}
                                            className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                                        >
                                            <div className="min-w-0 space-y-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-medium text-sm text-white truncate">
                                                        {inst.name}
                                                    </span>
                                                    <span
                                                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                                            inst.enabled
                                                                ? "bg-emerald-500/15 text-emerald-300"
                                                                : "bg-slate-800 text-slate-400"
                                                        }`}
                                                    >
                                                        {inst.enabled ? "Enabled" : "Disabled"}
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => void copyText(inst.ref)}
                                                    className="text-[11px] font-mono text-slate-400 hover:text-indigo-300 cursor-pointer"
                                                >
                                                    {inst.ref}
                                                </button>
                                                <div className="flex flex-wrap gap-1.5 pt-1">
                                                    {Object.entries(inst.config).map(([k, v]) => (
                                                        <span
                                                            key={k}
                                                            className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
                                                        >
                                                            {k}:{" "}
                                                            <strong className="text-white">
                                                                {String(v)}
                                                            </strong>
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2 shrink-0">
                                                {canWriteInstances && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            void handleToggleInstance(inst)
                                                        }
                                                        className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 cursor-pointer"
                                                    >
                                                        {inst.enabled ? "Disable" : "Enable"}
                                                    </button>
                                                )}
                                                {canDeleteInstances && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            void handleDeleteInstance(inst)
                                                        }
                                                        className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 hover:bg-rose-500/15 text-xs text-rose-300 cursor-pointer"
                                                    >
                                                        Delete
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {showUninstallModal && (
                <UninstallModal
                    module={module}
                    dependentInstances={instances.map((i) => ({
                        id: i.id,
                        name: i.name,
                        ref: i.ref,
                    }))}
                    busy={lifecycleBusy}
                    onCancel={() => setShowUninstallModal(false)}
                    onConfirm={(opts) => void handleConfirmUninstall(opts)}
                />
            )}
        </div>
    );
}
