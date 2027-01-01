import React, { useState } from "react";
import type { ModuleSummary } from "../types";

interface UninstallModalProps {
    module: ModuleSummary;
    dependentInstances: Array<{ id: string; name: string; ref: string }>;
    busy: boolean;
    onCancel: () => void;
    onConfirm: (opts: { force: boolean; deleteInstances: boolean }) => void;
}

export function UninstallModal({
    module,
    dependentInstances,
    busy,
    onCancel,
    onConfirm,
}: UninstallModalProps) {
    const [deleteInstances, setDeleteInstances] = useState(false);

    return (
        <div
            className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="uninstall-modal-title"
        >
            <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-6 space-y-4">
                <div className="space-y-1">
                    <h2 id="uninstall-modal-title" className="text-lg font-bold text-white">
                        Uninstall {module.name}?
                    </h2>
                    <p className="text-sm text-slate-400">
                        Uninstalling removes this module&apos;s features from the live POS backend
                        registry immediately. You can reinstall it at any time.
                    </p>
                </div>

                {dependentInstances.length > 0 && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 space-y-2.5">
                        <p className="text-xs font-semibold text-amber-200">
                            {dependentInstances.length} configured feature instance(s) currently
                            depend on this module:
                        </p>
                        <ul className="space-y-1 max-h-36 overflow-y-auto">
                            {dependentInstances.map((inst) => (
                                <li
                                    key={inst.id}
                                    className="text-xs text-amber-100/90 flex items-center justify-between gap-2"
                                >
                                    <span className="truncate font-medium">{inst.name}</span>
                                    <code className="text-[11px] text-amber-300/80 shrink-0">
                                        {inst.ref.slice(0, 26)}...
                                    </code>
                                </li>
                            ))}
                        </ul>
                        <label className="flex items-start gap-2 pt-1 text-xs text-slate-200 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={deleteInstances}
                                onChange={(e) => setDeleteInstances(e.target.checked)}
                                className="mt-0.5 rounded border-slate-600 bg-slate-950 text-rose-500"
                            />
                            <span>
                                Also permanently delete these {dependentInstances.length} instance(s)
                                (unchecked keeps them stored for future reinstall)
                            </span>
                        </label>
                    </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                    <button
                        type="button"
                        disabled={busy}
                        onClick={onCancel}
                        className="px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-sm font-medium text-slate-200 cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                            onConfirm({
                                force: dependentInstances.length > 0,
                                deleteInstances,
                            })
                        }
                        className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-sm font-semibold text-white cursor-pointer"
                    >
                        {busy
                            ? "Uninstalling..."
                            : dependentInstances.length > 0
                              ? "Force Uninstall"
                              : "Uninstall Module"}
                    </button>
                </div>
            </div>
        </div>
    );
}
