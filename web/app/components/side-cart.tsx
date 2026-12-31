import React from "react";
import styles from '~/components/SideCart.module.css';
import Button from "./base/Button";
import ClickableList from "./base/clickable-list";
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

    const activeItem = items.find(item => item.cartKey === activeCartKey);

    const subtotal = items.reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0);
    const discountAmount = discount
        ? Math.round(subtotal * (discount.percent / 100) * 100) / 100
        : 0;
    const total = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);

    const itemActionButtons = activeItem ? (
        <div className={styles.itemModButtons}>
            <Button onClick={() => updateQuantity(activeItem.cartKey, 1)}>+</Button>
            <Button onClick={() => updateQuantity(activeItem.cartKey, -1)}>-</Button>
            <Button onClick={() => {
                removeItem(activeItem.cartKey);
                setActiveCartKey(null);
                onActiveItemChange?.(null);
            }}>Remove</Button>
        </div>
    ) : null;

    return (
        <div className="flex flex-col h-full">
            <ClickableList
                itemActionButtons={itemActionButtons}
                interact={index => {
                    const clickedItem = items[index];
                    if (clickedItem) {
                        console.log(`Interacted with item: ${clickedItem.name}`);
                    }
                }}
                onActiveChange={nextActiveIndex => {
                    if (nextActiveIndex === null) {
                        setActiveCartKey(null);
                        onActiveItemChange?.(null);
                        return;
                    }

                    const nextKey = items[nextActiveIndex]?.cartKey ?? null;
                    setActiveCartKey(nextKey);
                    onActiveItemChange?.(nextKey);
                }}
            >
                {items.map(item => (
                    <div key={item.cartKey} id={`item-${item.cartKey}`}>
                        <span className={styles.itemName}>{item.name}</span>
                        <span>Quantity: {item.quantity ?? 1}</span>
                        <span>
                            Price: ${(item.price ?? 0).toFixed(2)}
                            {item.priceDisplayLabel ? ` (${item.priceDisplayLabel})` : ''}
                        </span>
                    </div>
                ))}
            </ClickableList>

            <div className="p-2 border-t text-sm space-y-1">
                <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>${subtotal.toFixed(2)}</span>
                </div>
                {discount && discountAmount > 0 && (
                    <div className="flex justify-between text-green-700">
                        <span>{discount.label}</span>
                        <span>-${discountAmount.toFixed(2)}</span>
                    </div>
                )}
                <div className="flex justify-between font-bold">
                    <span>Total</span>
                    <span>${total.toFixed(2)}</span>
                </div>
            </div>
        </div>
    );
}

export default SideCart;
