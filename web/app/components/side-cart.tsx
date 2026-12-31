import React from "react";
import type { FeatureRef } from "~/features";

export interface CartItem {
    cartKey: string;
    id: string | number;
    name: string;
    quantity: number;
    price: number;
    priceRef?: FeatureRef<"price">;
    priceDisplayLabel?: string;
    featureInput?: Record<string, unknown>;
}

export interface CartDiscount {
    percent: number;
    amount: number;
    label: string;
}

interface SideCartProps {
    items: CartItem[];
    discount?: CartDiscount | null;
    updateQuantity: (cartKey: string, delta: number) => void;
    removeItem: (cartKey: string) => void;
    onActiveItemChange?: (cartKey: string | null) => void;
}

function SideCart({ items, discount, updateQuantity, removeItem, onActiveItemChange }: SideCartProps) {
    const [activeCartKey, setActiveCartKey] = React.useState<string | null>(null);

    const subtotal = items.reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0);
    const discountAmount = discount
        ? Math.round(subtotal * (discount.percent / 100) * 100) / 100
        : 0;
    const total = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);
    const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

    function toggleActive(cartKey: string) {
        const next = activeCartKey === cartKey ? null : cartKey;
        setActiveCartKey(next);
        onActiveItemChange?.(next);
    }

    return (
        <aside className="bg-white border-r border-slate-200 flex flex-col min-h-0 overflow-hidden">
            {/* Cart Header */}
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Cart</h2>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold tabular-nums">
                    {itemCount} {itemCount === 1 ? "item" : "items"}
                </span>
            </div>

            {/* Line Items */}
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
                {items.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 text-slate-400">
                        <div className="text-sm font-medium text-slate-500">Cart is empty</div>
                        <p className="text-xs mt-1">Select items from the catalog to start an order.</p>
                    </div>
                ) : (
                    items.map((item) => {
                        const isSelected = activeCartKey === item.cartKey;
                        const lineTotal = Math.round(item.price * item.quantity * 100) / 100;

                        return (
                            <div
                                key={item.cartKey}
                                id={`item-${item.cartKey}`}
                                onClick={() => toggleActive(item.cartKey)}
                                className={`px-4 py-3 cursor-pointer transition ${
                                    isSelected ? "bg-indigo-50/70" : "hover:bg-slate-50"
                                }`}
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-sm font-semibold text-slate-900 truncate">
                                                {item.name}
                                            </span>
                                            {item.quantity > 1 && (
                                                <span className="text-xs font-semibold text-indigo-600">
                                                    ×{item.quantity}
                                                </span>
                                            )}
                                        </div>
                                        {item.priceDisplayLabel ? (
                                            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 inline-block rounded px-1.5 py-0.5 mt-1">
                                                {item.priceDisplayLabel}
                                            </div>
                                        ) : (
                                            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                                ${item.price.toFixed(2)} each
                                            </div>
                                        )}
                                    </div>
                                    <div className="text-sm font-bold text-slate-900 tabular-nums shrink-0">
                                        ${lineTotal.toFixed(2)}
                                    </div>
                                </div>

                                {isSelected && (
                                    <div
                                        className="flex items-center gap-2 mt-2.5 pt-2 border-t border-indigo-100"
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => updateQuantity(item.cartKey, -1)}
                                            className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-sm cursor-pointer"
                                            aria-label="Decrease quantity"
                                        >
                                            −
                                        </button>
                                        <span className="text-xs font-semibold text-slate-700 w-6 text-center tabular-nums">
                                            {item.quantity}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => updateQuantity(item.cartKey, 1)}
                                            className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-sm cursor-pointer"
                                            aria-label="Increase quantity"
                                        >
                                            +
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                removeItem(item.cartKey);
                                                setActiveCartKey(null);
                                                onActiveItemChange?.(null);
                                            }}
                                            className="ml-auto px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 cursor-pointer"
                                        >
                                            Remove
                                        </button>
                                    </div>
                                )}
                            </div>
                        );
                    })
                )}
            </div>

            {/* Totals Footer */}
            <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50/90 space-y-1.5">
                <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                    <span>Subtotal</span>
                    <span>${subtotal.toFixed(2)}</span>
                </div>
                {discount && discountAmount > 0 && (
                    <div className="flex justify-between text-xs font-medium text-emerald-700 tabular-nums">
                        <span>{discount.label}</span>
                        <span>-${discountAmount.toFixed(2)}</span>
                    </div>
                )}
                <div className="flex justify-between text-lg font-bold text-slate-900 pt-1 border-t border-slate-200 tabular-nums">
                    <span>Total</span>
                    <span>${total.toFixed(2)}</span>
                </div>
            </div>
        </aside>
    );
}

export default SideCart;
