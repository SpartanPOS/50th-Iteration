import React from "react";
import gridStyles from "./styling/Grid.module.css";
import { useAuth } from "~/context/auth";
import {
    parseFeatureRef,
    type FeatureCatalogCache,
    type SideActionSlot,
} from "~/features";

interface SideActionsProps {
    actions: SideActionSlot[];
    totalAmount: number;
    hasCartItems: boolean;
    featureCache: FeatureCatalogCache;
    onActionClick: (slot: SideActionSlot) => void | Promise<void>;
    handlePayNow: () => void | Promise<void>;
}

const VARIANT_CLASSES: Record<NonNullable<SideActionSlot["variant"]>, string> = {
    primary:
        "bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-400/60 text-indigo-100",
    danger:
        "bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/70 text-rose-100",
    default:
        "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100",
};

function SideActions({
    actions,
    totalAmount,
    hasCartItems,
    featureCache,
    onActionClick,
    handlePayNow,
}: SideActionsProps) {
    const { canAll } = useAuth();

    function isSlotRestricted(slot: SideActionSlot): boolean {
        const parsed = parseFeatureRef(slot.ref, "action");
        if (!parsed) return false;
        const inst = featureCache.instances.find((i) => i.id.toLowerCase() === parsed.uuid);
        const featureId = inst?.featureId ?? parsed.uuid;
        const manifest = featureCache.manifests.find(
            (m) => m.id.toLowerCase() === featureId.toLowerCase()
        );
        if (!manifest || manifest.requiredPermissions.length === 0) {
            return false;
        }
        return !canAll(manifest.requiredPermissions, manifest.permissionMode);
    }

    return (
        <div
            className={`side-actions ${gridStyles.sideActions} bg-slate-900 border-t border-r border-slate-800 p-3.5 text-slate-100 space-y-3`}
            id="side-actions"
        >
            <div className="flex items-center justify-between">
                <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                    Actions
                </span>
                <span className="text-[11px] text-slate-500 font-mono">feat:action</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
                {actions.map((slot) => {
                    const variant = slot.variant ?? "default";
                    const restricted = isSlotRestricted(slot);
                    return (
                        <button
                            key={slot.id}
                            type="button"
                            onClick={() => void onActionClick(slot)}
                            title={
                                restricted
                                    ? "Requires elevated role permission"
                                    : slot.ref
                            }
                            className={`action-item flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${VARIANT_CLASSES[variant]} ${
                                restricted ? "opacity-75" : ""
                            }`}
                        >
                            <span className="truncate">{slot.label}</span>
                            {restricted && (
                                <svg
                                    className="w-3.5 h-3.5 shrink-0 opacity-80"
                                    viewBox="0 0 20 20"
                                    fill="currentColor"
                                    aria-label="Permission required"
                                >
                                    <path
                                        fillRule="evenodd"
                                        d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z"
                                        clipRule="evenodd"
                                    />
                                </svg>
                            )}
                        </button>
                    );
                })}
            </div>

            <button
                key="PayNow"
                type="button"
                disabled={!hasCartItems}
                onClick={() => void handlePayNow()}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white font-bold text-sm shadow-lg shadow-emerald-950/30 transition cursor-pointer tabular-nums"
            >
                {hasCartItems ? `Pay Now — $${totalAmount.toFixed(2)}` : "Pay Now"}
            </button>
        </div>
    );
}

export default SideActions;
