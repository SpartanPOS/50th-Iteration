import React from "react";
import type { ModuleSummary } from "../types";

interface ModuleCardProps {
    module: ModuleSummary;
    selected: boolean;
    onSelect: () => void;
}

export function ModuleCard({ module, selected, onSelect }: ModuleCardProps) {
    const statusBadge = module.loadError
        ? { label: "Load Error", cls: "bg-rose-500/15 text-rose-300 border-rose-500/30" }
        : !module.installed
          ? { label: "Available", cls: "bg-slate-800 text-slate-300 border-slate-700" }
          : module.enabled
            ? { label: "Active", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" }
            : { label: "Disabled", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" };

    const sourceBadge =
        module.source === "builtin"
            ? { label: "Built-in", cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" }
            : { label: "Spartan Module", cls: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30" };

    const featureKinds = Array.from(new Set(module.features.map((f) => f.kind)));

    return (
        <button
            type="button"
            onClick={onSelect}
            className={`w-full text-left rounded-2xl border p-4 transition cursor-pointer ${
                selected
                    ? "bg-slate-900 border-indigo-500 ring-1 ring-indigo-500/40"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-700 hover:bg-slate-900"
            }`}
        >
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-sm text-white truncate">{module.name}</h3>
                        <span className="text-[11px] font-mono text-slate-500">v{module.version}</span>
                    </div>
                    <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {module.id}
                    </p>
                </div>
                <span
                    className={`shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-medium ${statusBadge.cls}`}
                >
                    {statusBadge.label}
                </span>
            </div>

            <p className="text-xs text-slate-400 line-clamp-2 mt-2.5 leading-relaxed">
                {module.loadError ? module.loadError : module.description}
            </p>

            <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-slate-800/80">
                <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-medium ${sourceBadge.cls}`}
                    >
                        {sourceBadge.label}
                    </span>
                    {featureKinds.map((kind) => (
                        <span
                            key={kind}
                            className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[10px] font-medium uppercase"
                        >
                            {kind}
                        </span>
                    ))}
                </div>
                {module.installed && (
                    <span className="text-[11px] text-slate-400 shrink-0">
                        {module.instanceCount} instance{module.instanceCount === 1 ? "" : "s"}
                    </span>
                )}
            </div>
        </button>
    );
}
