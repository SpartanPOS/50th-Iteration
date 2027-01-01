import React from "react";
import { useAdminAuth } from "../context/auth";

interface TopHeaderProps {
    rescanning: boolean;
    onRescan: () => void;
}

export function TopHeader({ rescanning, onRescan }: TopHeaderProps) {
    const { user, logout, can } = useAdminAuth();

    return (
        <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold text-sm shrink-0">
                        SM
                    </div>
                    <div className="min-w-0">
                        <h1 className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                            SpartanPOS Module Manager
                        </h1>
                        <p className="text-xs text-slate-400 hidden sm:block">
                            Isolated Backend Feature &amp; Module Administration
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2.5">
                    {can("modules:install") && (
                        <button
                            type="button"
                            disabled={rescanning}
                            onClick={onRescan}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 transition cursor-pointer disabled:opacity-50"
                        >
                            <span className={rescanning ? "animate-spin" : ""}>↻</span>
                            {rescanning ? "Scanning..." : "Rescan Modules"}
                        </button>
                    )}

                    {user && (
                        <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900 border border-slate-800 text-xs">
                            <span className="w-2 h-2 rounded-full bg-emerald-400" />
                            <span className="font-medium text-slate-100">{user.username}</span>
                            <span className="text-slate-400">({user.roles.join(", ")})</span>
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={() => void logout()}
                        className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-xs font-medium text-slate-300 hover:text-rose-200 transition cursor-pointer"
                    >
                        Sign Out
                    </button>
                </div>
            </div>
        </header>
    );
}
