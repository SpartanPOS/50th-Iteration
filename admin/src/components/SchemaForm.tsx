import React, { useEffect, useState } from "react";
import type { JsonSchemaObject, JsonSchemaProperty } from "../types";

interface SchemaFormProps {
    schema: JsonSchemaObject | undefined;
    value: Record<string, unknown>;
    onChange: (next: Record<string, unknown>) => void;
    disabled?: boolean;
}

function humanizeFieldKey(key: string): string {
    return key
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .replace(/^\w/, (c) => c.toUpperCase());
}

function resolvePropertySchema(prop: JsonSchemaProperty): JsonSchemaProperty {
    // Handle Zod optional/nullable represented as anyOf / oneOf with a null branch
    const branches = prop.anyOf ?? prop.oneOf;
    if (Array.isArray(branches)) {
        const nonNull = branches.find((b) => b.type !== "null");
        if (nonNull) {
            return { ...prop, ...nonNull };
        }
    }
    return prop;
}

function primaryType(prop: JsonSchemaProperty): string {
    if (Array.isArray(prop.type)) {
        return prop.type.find((t) => t !== "null") ?? "string";
    }
    return prop.type ?? "string";
}

export function SchemaForm({ schema, value, onChange, disabled = false }: SchemaFormProps) {
    const [rawMode, setRawMode] = useState(false);
    const [rawText, setRawText] = useState(() => JSON.stringify(value, null, 2));
    const [rawError, setRawError] = useState<string | null>(null);

    const properties = schema?.properties ?? {};
    const fieldEntries = Object.entries(properties);
    const requiredSet = new Set(schema?.required ?? []);

    useEffect(() => {
        if (!rawMode) {
            setRawText(JSON.stringify(value, null, 2));
            setRawError(null);
        }
    }, [value, rawMode]);

    function updateField(key: string, nextVal: unknown) {
        const copy = { ...value };
        if (nextVal === undefined) {
            delete copy[key];
        } else {
            copy[key] = nextVal;
        }
        onChange(copy);
    }

    function handleRawChange(text: string) {
        setRawText(text);
        try {
            const parsed = JSON.parse(text) as unknown;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                setRawError("Settings JSON must be an object");
                return;
            }
            setRawError(null);
            onChange(parsed as Record<string, unknown>);
        } catch {
            setRawError("Invalid JSON syntax");
        }
    }

    if (fieldEntries.length === 0) {
        return (
            <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 text-sm text-slate-400">
                This module does not define configurable settings fields.
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                    Configuration Fields ({fieldEntries.length})
                </span>
                <button
                    type="button"
                    onClick={() => {
                        if (!rawMode) {
                            setRawText(JSON.stringify(value, null, 2));
                            setRawError(null);
                        }
                        setRawMode((prev) => !prev);
                    }}
                    className="text-xs font-medium text-indigo-400 hover:text-indigo-300 cursor-pointer"
                >
                    {rawMode ? "Switch to Guided Form" : "Edit Raw JSON"}
                </button>
            </div>

            {rawMode ? (
                <div className="space-y-2">
                    <textarea
                        rows={10}
                        disabled={disabled}
                        value={rawText}
                        onChange={(e) => handleRawChange(e.target.value)}
                        spellCheck={false}
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 p-3 font-mono text-xs text-slate-100 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                    />
                    {rawError && <p className="text-xs text-rose-400">{rawError}</p>}
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {fieldEntries.map(([key, rawProp]) => {
                        const prop = resolvePropertySchema(rawProp);
                        const type = primaryType(prop);
                        const isRequired = requiredSet.has(key);
                        const currentVal = value[key];

                        if (type === "boolean") {
                            const checked = Boolean(currentVal ?? prop.default ?? false);
                            return (
                                <div
                                    key={key}
                                    className="md:col-span-2 flex items-center justify-between gap-4 rounded-xl bg-slate-950/70 border border-slate-800 px-4 py-3"
                                >
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <span className="text-sm font-medium text-slate-100">
                                                {humanizeFieldKey(key)}
                                            </span>
                                            <code className="text-[11px] text-slate-500">{key}</code>
                                        </div>
                                        {prop.description && (
                                            <p className="text-xs text-slate-400 mt-0.5">
                                                {prop.description}
                                            </p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={checked}
                                        disabled={disabled}
                                        onClick={() => updateField(key, !checked)}
                                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition cursor-pointer disabled:opacity-50 ${
                                            checked ? "bg-emerald-500" : "bg-slate-700"
                                        }`}
                                    >
                                        <span
                                            className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                                                checked ? "translate-x-6" : "translate-x-1"
                                            }`}
                                        />
                                    </button>
                                </div>
                            );
                        }

                        if (Array.isArray(prop.enum) && prop.enum.length > 0) {
                            const strVal =
                                currentVal !== undefined && currentVal !== null
                                    ? String(currentVal)
                                    : String(prop.default ?? prop.enum[0]);
                            return (
                                <div key={key} className="space-y-1.5">
                                    <label className="flex items-center justify-between text-xs font-medium text-slate-300">
                                        <span>
                                            {humanizeFieldKey(key)}
                                            {isRequired && <span className="text-rose-400 ml-0.5">*</span>}
                                        </span>
                                        <code className="text-[11px] text-slate-500">{key}</code>
                                    </label>
                                    <select
                                        disabled={disabled}
                                        value={strVal}
                                        onChange={(e) => updateField(key, e.target.value)}
                                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                                    >
                                        {prop.enum.map((opt) => (
                                            <option key={String(opt)} value={String(opt)}>
                                                {String(opt)}
                                            </option>
                                        ))}
                                    </select>
                                    {prop.description && (
                                        <p className="text-xs text-slate-400">{prop.description}</p>
                                    )}
                                </div>
                            );
                        }

                        if (type === "number" || type === "integer") {
                            const minVal =
                                prop.minimum ??
                                (prop.exclusiveMinimum !== undefined
                                    ? prop.exclusiveMinimum + (type === "integer" ? 1 : 0.01)
                                    : undefined);
                            const numStr =
                                currentVal !== undefined && currentVal !== null
                                    ? String(currentVal)
                                    : "";
                            return (
                                <div key={key} className="space-y-1.5">
                                    <label className="flex items-center justify-between text-xs font-medium text-slate-300">
                                        <span>
                                            {humanizeFieldKey(key)}
                                            {isRequired && <span className="text-rose-400 ml-0.5">*</span>}
                                        </span>
                                        <code className="text-[11px] text-slate-500">{key}</code>
                                    </label>
                                    <input
                                        type="number"
                                        disabled={disabled}
                                        required={isRequired}
                                        min={minVal}
                                        max={prop.maximum}
                                        step={type === "integer" ? 1 : "any"}
                                        value={numStr}
                                        onChange={(e) => {
                                            const raw = e.target.value;
                                            if (raw === "") {
                                                updateField(key, isRequired ? 0 : undefined);
                                                return;
                                            }
                                            const parsed =
                                                type === "integer"
                                                    ? parseInt(raw, 10)
                                                    : parseFloat(raw);
                                            if (Number.isFinite(parsed)) {
                                                updateField(key, parsed);
                                            }
                                        }}
                                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                                    />
                                    {prop.description && (
                                        <p className="text-xs text-slate-400">{prop.description}</p>
                                    )}
                                </div>
                            );
                        }

                        // Default: string input
                        const strVal =
                            currentVal !== undefined && currentVal !== null
                                ? String(currentVal)
                                : "";
                        return (
                            <div key={key} className="space-y-1.5">
                                <label className="flex items-center justify-between text-xs font-medium text-slate-300">
                                    <span>
                                        {humanizeFieldKey(key)}
                                        {isRequired && <span className="text-rose-400 ml-0.5">*</span>}
                                    </span>
                                    <code className="text-[11px] text-slate-500">{key}</code>
                                </label>
                                <input
                                    type="text"
                                    disabled={disabled}
                                    required={isRequired}
                                    minLength={prop.minLength}
                                    maxLength={prop.maxLength}
                                    value={strVal}
                                    placeholder={prop.default !== undefined ? String(prop.default) : ""}
                                    onChange={(e) => {
                                        const v = e.target.value;
                                        if (v === "" && !isRequired) {
                                            updateField(key, undefined);
                                        } else {
                                            updateField(key, v);
                                        }
                                    }}
                                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
                                />
                                {prop.description && (
                                    <p className="text-xs text-slate-400">{prop.description}</p>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
