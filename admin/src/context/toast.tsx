import React, { createContext, useCallback, useContext, useState } from "react";

type ToastKind = "success" | "error" | "info" | "warning";

interface ToastItem {
    id: number;
    message: string;
    kind: ToastKind;
}

interface ToastContextValue {
    pushToast: (message: string, kind?: ToastKind, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([]);

    const pushToast = useCallback(
        (message: string, kind: ToastKind = "info", durationMs: number = 3500) => {
            const id = Date.now() + Math.floor(Math.random() * 10000);
            setToasts((prev) => [...prev, { id, message, kind }]);
            window.setTimeout(() => {
                setToasts((prev) => prev.filter((t) => t.id !== id));
            }, durationMs);
        },
        []
    );

    return (
        <ToastContext.Provider value={{ pushToast }}>
            {children}
            <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
                {toasts.map((toast) => {
                    const color =
                        toast.kind === "success"
                            ? "bg-emerald-950/95 border-emerald-500/50 text-emerald-100"
                            : toast.kind === "error"
                              ? "bg-rose-950/95 border-rose-500/50 text-rose-100"
                              : toast.kind === "warning"
                                ? "bg-amber-950/95 border-amber-500/50 text-amber-100"
                                : "bg-slate-900/95 border-indigo-500/40 text-slate-100";
                    return (
                        <div
                            key={toast.id}
                            className={`pointer-events-auto rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur ${color}`}
                        >
                            {toast.message}
                        </div>
                    );
                })}
            </div>
        </ToastContext.Provider>
    );
}

export function useToast(): ToastContextValue {
    const ctx = useContext(ToastContext);
    if (!ctx) throw new Error("useToast must be used inside ToastProvider");
    return ctx;
}
