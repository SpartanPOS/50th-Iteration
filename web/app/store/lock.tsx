import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "~/context/auth";

const INACTIVITY_MS = 5 * 60 * 1000;

function LockScreen() {
    const { user, isLocked, isInitializing, login, lock } = useAuth();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        if (user?.username && !username) {
            setUsername(user.username);
        }
    }, [user?.username]);

    // Fixed inactivity auto-lock timer: active only when unlocked
    useEffect(() => {
        if (isLocked) {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }
            return;
        }

        const resetInactivityTimer = () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
            timerRef.current = setTimeout(() => {
                lock();
            }, INACTIVITY_MS);
        };

        const activityEvents: Array<keyof WindowEventMap> = [
            "mousemove",
            "mousedown",
            "keydown",
            "touchstart",
            "scroll",
        ];

        activityEvents.forEach((eventName) => {
            window.addEventListener(eventName, resetInactivityTimer, { passive: true });
        });

        resetInactivityTimer();

        return () => {
            activityEvents.forEach((eventName) => {
                window.removeEventListener(eventName, resetInactivityTimer);
            });
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }
        };
    }, [isLocked, lock]);

    async function handleUnlock(e: React.FormEvent) {
        e.preventDefault();
        if (!username.trim() || !password) {
            setError("Enter your username and password.");
            return;
        }
        setSubmitting(true);
        setError("");
        const result = await login(username, password);
        setSubmitting(false);

        if (result.ok) {
            setPassword("");
            setError("");
        } else {
            setError(result.error);
        }
    }

    if (isInitializing || !isLocked) {
        return null;
    }

    return (
        <div className="lock-screen" role="dialog" aria-modal="true" aria-label="POS Session Locked">
            <form
                onSubmit={(e) => void handleUnlock(e)}
                className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl p-6 text-slate-100 space-y-5"
            >
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center font-bold text-white shadow-inner">
                        50
                    </div>
                    <div>
                        <h2 className="text-lg font-semibold text-white">50th POS Locked</h2>
                        <p className="text-xs text-slate-400">Sign in to resume terminal session</p>
                    </div>
                </div>

                <div className="space-y-3">
                    <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1">
                            Username
                        </label>
                        <input
                            type="text"
                            autoComplete="username"
                            placeholder="e.g. manager"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-400 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1">
                            Password
                        </label>
                        <input
                            type="password"
                            autoComplete="current-password"
                            placeholder="Enter password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full px-3.5 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-400 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30"
                        />
                    </div>
                </div>

                {error && (
                    <div className="rounded-lg bg-rose-950/80 border border-rose-700/70 px-3 py-2 text-xs text-rose-200">
                        {error}
                    </div>
                )}

                <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-sm transition cursor-pointer"
                >
                    {submitting ? "Signing in..." : "Unlock Terminal"}
                </button>
            </form>
        </div>
    );
}

export default LockScreen;
