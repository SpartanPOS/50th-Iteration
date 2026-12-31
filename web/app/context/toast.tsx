import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

export type ToastTone = "info" | "success" | "warning" | "error";

export interface ToastItem {
    id: string;
    message: string;
    tone: ToastTone;
}

interface ToastContextValue {
    pushToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
    dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_STYLES: Record<ToastTone, string> = {
    info: "bg-slate-900 border-slate-700 text-slate-100",
    success: "bg-emerald-950 border-emerald-600/70 text-emerald-100",
    warning: "bg-amber-950 border-amber-500/70 text-amber-100",
    error: "bg-rose-950 border-rose-600/80 text-rose-100",
};

const TONE_DOT: Record<ToastTone, string> = {
    info: "bg-indigo-400",
    success: "bg-emerald-400",
    warning: "bg-amber-400",
    error: "bg-rose-400",
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([]);

    const dismissToast = useCallback((id: string) => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
    }, []);

    const pushToast = useCallback(
        (message: string, tone: ToastTone = "info", durationMs = 3500) => {
            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
            if (durationMs > 0) {
                setTimeout(() => {
                    setToasts((prev) => prev.filter((t) => t.id !== id));
                }, durationMs);
            }
        },
        []
    );

    const value = useMemo(() => ({ pushToast, dismissToast }), [pushToast, dismissToast]);

    return (
        <ToastContext.Provider value={value}>
            {children}
            {toasts.length > 0 && (
                <div
                    className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none"
                    aria-live="polite"
                >
                    {toasts.map((toast) => (
                        <div
                            key={toast.id}
                            className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-xl border shadow-xl text-sm ${TONE_STYLES[toast.tone]}`}
                        >
                            <div className="flex items-center gap-2.5 min-w-0">
                                <span className={`w-2 h-2 rounded-full shrink-0 ${TONE_DOT[toast.tone]}`} />
                                <span className="truncate">{toast.message}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => dismissToast(toast.id)}
                                className="text-xs opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                                aria-label="Dismiss notification"
                            >
                                ✕
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </ToastContext.Provider>
    );
}

export function useToast(): ToastContextValue {
    const ctx = useContext(ToastContext);
    if (!ctx) {
        throw new Error("useToast must be used inside <ToastProvider>");
    }
    return ctx;
}
