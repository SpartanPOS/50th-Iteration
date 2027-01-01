import React, { useState } from "react";
import { useAdminAuth } from "../context/auth";

export function LoginGate() {
    const { login } = useAdminAuth();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        setError(null);
        setSubmitting(true);
        const res = await login(username, password);
        setSubmitting(false);
        if (!res.ok) {
            setError(res.error);
        }
    }

    return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-slate-900/90 border border-slate-800 shadow-2xl p-8 space-y-6">
                <div className="space-y-2">
                    <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-medium">
                        <span className="w-2 h-2 rounded-full bg-indigo-400" />
                        Isolated Admin Console
                    </div>
                    <h1 className="text-2xl font-bold tracking-tight text-white">
                        Backend Module Manager
                    </h1>
                    <p className="text-sm text-slate-400">
                        Sign in with an administrator account holding{" "}
                        <code className="text-xs px-1.5 py-0.5 rounded bg-slate-800 text-indigo-300">
                            modules:read
                        </code>{" "}
                        permissions to discover, install, and configure backend modules.
                    </p>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200"
                    >
                        {error}
                    </div>
                )}

                <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                    <div>
                        <label
                            htmlFor="admin-username"
                            className="block text-xs font-medium text-slate-300 mb-1.5"
                        >
                            Administrator Username
                        </label>
                        <input
                            id="admin-username"
                            type="text"
                            autoComplete="username"
                            required
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder="admin"
                            className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        />
                    </div>

                    <div>
                        <label
                            htmlFor="admin-password"
                            className="block text-xs font-medium text-slate-300 mb-1.5"
                        >
                            Password
                        </label>
                        <input
                            id="admin-password"
                            type="password"
                            autoComplete="current-password"
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••••••"
                            className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={submitting}
                        className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition cursor-pointer"
                    >
                        {submitting ? "Verifying Credentials..." : "Sign In to Module Manager"}
                    </button>
                </form>

                <div className="pt-3 border-t border-slate-800/80 text-xs text-slate-500 flex items-center justify-between">
                    <span>Session stored in tab memory only</span>
                    <span className="font-mono text-slate-400">
                        {typeof window !== "undefined" ? window.location.host : "127.0.0.1:3001"}
                    </span>
                </div>
            </div>
        </div>
    );
}
