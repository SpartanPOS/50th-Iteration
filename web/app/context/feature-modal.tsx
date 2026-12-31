import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { FeatureInputFieldMeta, FeatureModalController } from "~/features/contracts";

type ActiveModalRequest =
    | {
          type: "weight";
          itemName: string;
          unit: string;
          ratePerUnit: number | null;
          resolve: (value: { weight: number } | null) => void;
      }
    | {
          type: "confirm";
          title: string;
          message: string;
          confirmLabel: string;
          danger: boolean;
          allowReason: boolean;
          reasonPresets: string[];
          resolve: (value: { confirmed: true; reason?: string } | null) => void;
      }
    | {
          type: "fields";
          title: string;
          subtitle?: string;
          fields: FeatureInputFieldMeta[];
          resolve: (value: Record<string, unknown> | null) => void;
      };

const FeatureModalContext = createContext<FeatureModalController | null>(null);

function WeightKeypadModal({
    request,
    onClose,
}: {
    request: Extract<ActiveModalRequest, { type: "weight" }>;
    onClose: (result: { weight: number } | null) => void;
}) {
    const [rawValue, setRawValue] = useState("1.00");

    const numericWeight = Number(rawValue);
    const valid = Number.isFinite(numericWeight) && numericWeight > 0;
    const computedTotal =
        valid && request.ratePerUnit !== null
            ? Math.round(numericWeight * request.ratePerUnit * 100) / 100
            : null;

    const appendDigit = useCallback((digit: string) => {
        setRawValue((prev) => {
            if (digit === ".") {
                if (prev.includes(".")) return prev;
                return prev === "" ? "0." : `${prev}.`;
            }
            if (prev === "0" || prev === "1.00") {
                return digit;
            }
            if (prev.length >= 8) return prev;
            return `${prev}${digit}`;
        });
    }, []);

    const backspace = useCallback(() => {
        setRawValue((prev) => (prev.length <= 1 ? "0" : prev.slice(0, -1)));
    }, []);

    const clear = useCallback(() => {
        setRawValue("0");
    }, []);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                onClose(null);
            } else if (e.key === "Enter" && valid) {
                onClose({ weight: numericWeight });
            } else if (e.key === "Backspace") {
                backspace();
            } else if (/^[0-9.]$/.test(e.key)) {
                appendDigit(e.key);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [appendDigit, backspace, numericWeight, onClose, valid]);

    const presets = [0.25, 0.5, 1.0, 2.0];

    return (
        <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Weight Pricing"
        >
            <div className="w-full max-w-sm rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl p-5 text-slate-100 space-y-4">
                <div className="text-center">
                    <div className="text-xs uppercase tracking-wider font-semibold text-amber-400">
                        Weight Pricing
                    </div>
                    <h3 className="text-base font-semibold text-white mt-0.5">
                        {request.itemName}
                        {request.ratePerUnit !== null
                            ? ` ($${request.ratePerUnit.toFixed(2)}/${request.unit})`
                            : ""}
                    </h3>
                </div>

                {/* Big numeric readout */}
                <div className="rounded-xl bg-slate-800/80 border border-slate-700 py-3 px-4 text-center">
                    <div className="text-4xl font-bold tracking-tight tabular-nums text-white">
                        {rawValue || "0"}{" "}
                        <span className="text-xl font-medium text-slate-400">{request.unit}</span>
                    </div>
                    {computedTotal !== null && (
                        <div className="text-sm font-medium text-emerald-400 mt-1 tabular-nums">
                            Total: ${computedTotal.toFixed(2)}
                        </div>
                    )}
                </div>

                {/* Quick presets */}
                <div className="grid grid-cols-4 gap-2">
                    {presets.map((preset) => (
                        <button
                            key={preset}
                            type="button"
                            onClick={() => setRawValue(String(preset))}
                            className="py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition cursor-pointer"
                        >
                            {preset} {request.unit}
                        </button>
                    ))}
                </div>

                {/* Touch numpad */}
                <div className="grid grid-cols-4 gap-2">
                    {["1", "2", "3"].map((d) => (
                        <button
                            key={d}
                            type="button"
                            onClick={() => appendDigit(d)}
                            className="h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-lg font-semibold text-white transition cursor-pointer"
                        >
                            {d}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={backspace}
                        aria-label="Backspace"
                        className="h-12 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-sm font-semibold text-slate-300 transition cursor-pointer"
                    >
                        ⌫
                    </button>

                    {["4", "5", "6"].map((d) => (
                        <button
                            key={d}
                            type="button"
                            onClick={() => appendDigit(d)}
                            className="h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-lg font-semibold text-white transition cursor-pointer"
                        >
                            {d}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={clear}
                        className="h-12 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-xs font-semibold text-slate-300 transition cursor-pointer"
                    >
                        Clear
                    </button>

                    {["7", "8", "9"].map((d) => (
                        <button
                            key={d}
                            type="button"
                            onClick={() => appendDigit(d)}
                            className="h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-lg font-semibold text-white transition cursor-pointer"
                        >
                            {d}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={() => appendDigit(".")}
                        className="h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-xl font-bold text-white transition cursor-pointer"
                    >
                        .
                    </button>

                    <button
                        type="button"
                        onClick={() => appendDigit("0")}
                        className="col-span-3 h-12 rounded-xl bg-slate-800 hover:bg-slate-700 text-lg font-semibold text-white transition cursor-pointer"
                    >
                        0
                    </button>
                    <button
                        type="button"
                        disabled={!valid}
                        onClick={() => valid && onClose({ weight: numericWeight })}
                        className="h-12 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-lg font-bold text-white transition cursor-pointer"
                        aria-label="Confirm weight"
                    >
                        ↵
                    </button>
                </div>

                {/* Footer buttons */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                        type="button"
                        onClick={() => onClose(null)}
                        className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm font-medium text-slate-200 transition cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={!valid}
                        onClick={() => valid && onClose({ weight: numericWeight })}
                        className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-sm font-semibold text-white transition cursor-pointer"
                    >
                        Add to Cart
                    </button>
                </div>
            </div>
        </div>
    );
}

function ConfirmActionModal({
    request,
    onClose,
}: {
    request: Extract<ActiveModalRequest, { type: "confirm" }>;
    onClose: (result: { confirmed: true; reason?: string } | null) => void;
}) {
    const [reason, setReason] = useState("");

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose(null);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    return (
        <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label={request.title}
        >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 space-y-4 text-slate-900">
                <div>
                    <h3 className="text-lg font-semibold text-slate-900">{request.title}</h3>
                    <p className="text-sm text-slate-600 mt-1">{request.message}</p>
                </div>

                {request.allowReason && (
                    <div className="space-y-2">
                        <label className="block text-xs font-medium text-slate-600">
                            Audit Reason (optional — logged to Kafka)
                        </label>
                        {request.reasonPresets.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                                {request.reasonPresets.map((preset) => (
                                    <button
                                        key={preset}
                                        type="button"
                                        onClick={() => setReason(preset)}
                                        className={`px-2.5 py-1 rounded-full text-xs border transition cursor-pointer ${
                                            reason === preset
                                                ? "bg-indigo-50 border-indigo-400 text-indigo-700 font-medium"
                                                : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                                        }`}
                                    >
                                        {preset}
                                    </button>
                                ))}
                            </div>
                        )}
                        <input
                            type="text"
                            placeholder="Enter reason..."
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        />
                    </div>
                )}

                <div className="flex justify-end gap-2.5 pt-2">
                    <button
                        type="button"
                        onClick={() => onClose(null)}
                        className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            onClose({
                                confirmed: true,
                                ...(reason.trim() ? { reason: reason.trim() } : {}),
                            })
                        }
                        className={`px-4 py-2 rounded-lg text-sm font-semibold text-white transition cursor-pointer ${
                            request.danger
                                ? "bg-rose-600 hover:bg-rose-500"
                                : "bg-indigo-600 hover:bg-indigo-500"
                        }`}
                    >
                        {request.confirmLabel}
                    </button>
                </div>
            </div>
        </div>
    );
}

function GenericFieldsModal({
    request,
    onClose,
}: {
    request: Extract<ActiveModalRequest, { type: "fields" }>;
    onClose: (result: Record<string, unknown> | null) => void;
}) {
    const [values, setValues] = useState<Record<string, string>>({});

    function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        const out: Record<string, unknown> = {};
        for (const field of request.fields) {
            const raw = values[field.key] ?? "";
            if (field.required && raw.trim() === "") return;
            out[field.key] = field.type === "number" ? Number(raw) : raw;
        }
        onClose(out);
    }

    return (
        <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label={request.title}
        >
            <form
                onSubmit={handleSubmit}
                className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-6 space-y-4 text-slate-900"
            >
                <div>
                    <h3 className="text-lg font-semibold text-slate-900">{request.title}</h3>
                    {request.subtitle && (
                        <p className="text-sm text-slate-500 mt-0.5">{request.subtitle}</p>
                    )}
                </div>

                <div className="space-y-3">
                    {request.fields.map((field) => (
                        <div key={field.key}>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                                {field.label}
                                {field.required && <span className="text-rose-500 ml-0.5">*</span>}
                            </label>
                            <input
                                type={field.type}
                                required={field.required}
                                min={field.min}
                                step={field.step}
                                placeholder={field.placeholder}
                                value={values[field.key] ?? ""}
                                onChange={(e) =>
                                    setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                                }
                                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                        </div>
                    ))}
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                    <button
                        type="button"
                        onClick={() => onClose(null)}
                        className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-semibold text-white transition cursor-pointer"
                    >
                        Continue
                    </button>
                </div>
            </form>
        </div>
    );
}

export function FeatureModalProvider({ children }: { children: React.ReactNode }) {
    const [activeModal, setActiveModal] = useState<ActiveModalRequest | null>(null);

    const promptWeight = useCallback<FeatureModalController["promptWeight"]>(
        ({ itemName, unit, ratePerUnit = null }) =>
            new Promise((resolve) => {
                setActiveModal({
                    type: "weight",
                    itemName,
                    unit,
                    ratePerUnit,
                    resolve,
                });
            }),
        []
    );

    const confirmAction = useCallback<FeatureModalController["confirmAction"]>(
        ({
            title,
            message,
            confirmLabel = "Confirm",
            danger = false,
            allowReason = false,
            reasonPresets = [],
        }) =>
            new Promise((resolve) => {
                setActiveModal({
                    type: "confirm",
                    title,
                    message,
                    confirmLabel,
                    danger,
                    allowReason,
                    reasonPresets,
                    resolve,
                });
            }),
        []
    );

    const promptFields = useCallback<FeatureModalController["promptFields"]>(
        ({ title, subtitle, fields }) =>
            new Promise((resolve) => {
                setActiveModal({
                    type: "fields",
                    title,
                    subtitle,
                    fields,
                    resolve,
                });
            }),
        []
    );

    const controller = useMemo<FeatureModalController>(
        () => ({ promptWeight, confirmAction, promptFields }),
        [promptWeight, confirmAction, promptFields]
    );

    return (
        <FeatureModalContext.Provider value={controller}>
            {children}
            {activeModal?.type === "weight" && (
                <WeightKeypadModal
                    request={activeModal}
                    onClose={(res) => {
                        const resolver = activeModal.resolve;
                        setActiveModal(null);
                        resolver(res);
                    }}
                />
            )}
            {activeModal?.type === "confirm" && (
                <ConfirmActionModal
                    request={activeModal}
                    onClose={(res) => {
                        const resolver = activeModal.resolve;
                        setActiveModal(null);
                        resolver(res);
                    }}
                />
            )}
            {activeModal?.type === "fields" && (
                <GenericFieldsModal
                    request={activeModal}
                    onClose={(res) => {
                        const resolver = activeModal.resolve;
                        setActiveModal(null);
                        resolver(res);
                    }}
                />
            )}
        </FeatureModalContext.Provider>
    );
}

export function useFeatureModal(): FeatureModalController {
    const ctx = useContext(FeatureModalContext);
    if (!ctx) {
        throw new Error("useFeatureModal must be used inside <FeatureModalProvider>");
    }
    return ctx;
}
