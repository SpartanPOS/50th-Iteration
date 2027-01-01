import React, { useCallback, useEffect, useMemo, useState } from "react";
import { fetchModuleDetail, fetchModules, rescanModules } from "./api";
import { LoginGate } from "./components/LoginGate";
import { ModuleCard } from "./components/ModuleCard";
import { ModuleDetailPanel } from "./components/ModuleDetailPanel";
import { TopHeader } from "./components/TopHeader";
import { AdminAuthProvider, useAdminAuth } from "./context/auth";
import { ToastProvider, useToast } from "./context/toast";
import type { FeatureInstance, ModuleStats, ModuleSummary } from "./types";

type FilterMode = "all" | "installed" | "available" | "builtin" | "spartan_module";

function ModuleManagerShell() {
    const { user, isLoading } = useAdminAuth();
    const { pushToast } = useToast();

    const [modules, setModules] = useState<ModuleSummary[]>([]);
    const [stats, setStats] = useState<ModuleStats>({
        total: 0,
        installed: 0,
        enabled: 0,
        available: 0,
        errors: 0,
    });
    const [loadingModules, setLoadingModules] = useState(false);
    const [rescanning, setRescanning] = useState(false);

    const [filter, setFilter] = useState<FilterMode>("all");
    const [search, setSearch] = useState("");
    const [selectedId, setSelectedId] = useState<string | null>(null);

    const [selectedInstances, setSelectedInstances] = useState<FeatureInstance[]>([]);
    const [loadingInstances, setLoadingInstances] = useState(false);

    const loadModules = useCallback(async () => {
        setLoadingModules(true);
        const res = await fetchModules();
        setLoadingModules(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        setModules(res.data.data);
        setStats(res.data.stats);
        setSelectedId((prev) => {
            if (prev && res.data.data.some((m) => m.id === prev)) return prev;
            return res.data.data[0]?.id ?? null;
        });
    }, [pushToast]);

    const loadDetail = useCallback(async (moduleId: string) => {
        setLoadingInstances(true);
        const res = await fetchModuleDetail(moduleId);
        setLoadingInstances(false);
        if (!res.ok) {
            setSelectedInstances([]);
            return;
        }
        setSelectedInstances(res.data.instances);
        setModules((prev) => prev.map((m) => (m.id === moduleId ? res.data.data : m)));
    }, []);

    useEffect(() => {
        if (!user) return;
        void loadModules();
    }, [user, loadModules]);

    useEffect(() => {
        if (!user || !selectedId) {
            setSelectedInstances([]);
            return;
        }
        void loadDetail(selectedId);
    }, [user, selectedId, loadDetail]);

    const filteredModules = useMemo(() => {
        const q = search.trim().toLowerCase();
        return modules.filter((mod) => {
            if (filter === "installed" && !mod.installed) return false;
            if (filter === "available" && mod.installed) return false;
            if (filter === "builtin" && mod.source !== "builtin") return false;
            if (filter === "spartan_module" && mod.source !== "spartan_module") return false;

            if (!q) return true;
            return (
                mod.name.toLowerCase().includes(q) ||
                mod.id.toLowerCase().includes(q) ||
                mod.description.toLowerCase().includes(q) ||
                mod.tags.some((t) => t.toLowerCase().includes(q)) ||
                mod.features.some(
                    (f) => f.name.toLowerCase().includes(q) || f.slug.toLowerCase().includes(q)
                )
            );
        });
    }, [modules, filter, search]);

    const selectedModule = useMemo(
        () => modules.find((m) => m.id === selectedId) ?? null,
        [modules, selectedId]
    );

    async function handleRescan() {
        setRescanning(true);
        const res = await rescanModules();
        setRescanning(false);
        if (!res.ok) {
            pushToast(res.error, "error");
            return;
        }
        await loadModules();
        pushToast(`Rescanned modules (${res.data.data.length} discovered)`, "success");
    }

    function handleModuleUpdated(updated: ModuleSummary) {
        setModules((prev) => {
            const next = prev.map((m) => (m.id === updated.id ? updated : m));
            setStats({
                total: next.length,
                installed: next.filter((m) => m.installed).length,
                enabled: next.filter((m) => m.installed && m.enabled).length,
                available: next.filter((m) => !m.installed && !m.loadError).length,
                errors: next.filter((m) => Boolean(m.loadError)).length,
            });
            return next;
        });
    }

    if (isLoading) {
        return (
            <div className="min-h-screen bg-slate-950 flex items-center justify-center text-sm text-slate-400">
                Verifying administrator session...
            </div>
        );
    }

    if (!user) {
        return <LoginGate />;
    }

    const filterTabs: Array<{ key: FilterMode; label: string }> = [
        { key: "all", label: `All (${stats.total})` },
        { key: "installed", label: `Installed (${stats.installed})` },
        { key: "available", label: `Available (${stats.available})` },
        { key: "builtin", label: "Built-in" },
        { key: "spartan_module", label: "Spartan Modules" },
    ];

    return (
        <div className="min-h-screen bg-slate-950 text-slate-100">
            <TopHeader rescanning={rescanning} onRescan={() => void handleRescan()} />

            <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
                {/* Summary Metric Strip */}
                <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                        <div className="text-xs text-slate-400">Discovered Modules</div>
                        <div className="text-2xl font-bold text-white mt-1">{stats.total}</div>
                    </div>
                    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                        <div className="text-xs text-slate-400">Installed</div>
                        <div className="text-2xl font-bold text-indigo-300 mt-1">
                            {stats.installed}
                        </div>
                    </div>
                    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                        <div className="text-xs text-slate-400">Active / Enabled</div>
                        <div className="text-2xl font-bold text-emerald-300 mt-1">
                            {stats.enabled}
                        </div>
                    </div>
                    <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4">
                        <div className="text-xs text-slate-400">Available to Install</div>
                        <div className="text-2xl font-bold text-cyan-300 mt-1">
                            {stats.available}
                        </div>
                    </div>
                </section>

                {/* Filter & Search Bar */}
                <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        {filterTabs.map((tab) => (
                            <button
                                key={tab.key}
                                type="button"
                                onClick={() => setFilter(tab.key)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                                    filter === tab.key
                                        ? "bg-indigo-600 text-white"
                                        : "bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200"
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search modules, slugs, tags..."
                        className="w-full md:w-72 rounded-xl bg-slate-900 border border-slate-800 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                </section>

                {/* Main Master-Detail Layout */}
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    <div className="lg:col-span-5 xl:col-span-4 space-y-3">
                        {loadingModules && modules.length === 0 ? (
                            <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-6 text-sm text-slate-400">
                                Loading backend modules...
                            </div>
                        ) : filteredModules.length === 0 ? (
                            <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-6 text-sm text-slate-400">
                                No modules match the current filter.
                            </div>
                        ) : (
                            filteredModules.map((mod) => (
                                <ModuleCard
                                    key={mod.id}
                                    module={mod}
                                    selected={mod.id === selectedId}
                                    onSelect={() => setSelectedId(mod.id)}
                                />
                            ))
                        )}
                    </div>

                    <div className="lg:col-span-7 xl:col-span-8">
                        {selectedModule ? (
                            <ModuleDetailPanel
                                module={selectedModule}
                                instances={selectedInstances}
                                loadingInstances={loadingInstances}
                                onModuleUpdated={handleModuleUpdated}
                                onInstancesChanged={() => {
                                    if (selectedId) void loadDetail(selectedId);
                                }}
                            />
                        ) : (
                            <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-10 text-center text-sm text-slate-400">
                                Select a backend module from the list to inspect its features,
                                install or uninstall it, and configure its settings.
                            </div>
                        )}
                    </div>
                </section>
            </main>
        </div>
    );
}

export default function App() {
    return (
        <ToastProvider>
            <AdminAuthProvider>
                <ModuleManagerShell />
            </AdminAuthProvider>
        </ToastProvider>
    );
}
