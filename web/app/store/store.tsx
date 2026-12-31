import { useEffect, useMemo, useState } from "react";
import ItemsAvailable from "../components/items-available";
import type { Item } from "../components/items-available";
import SideActions from "../components/side-actions";
import SideCart, { type CartDiscount, type CartItem } from "../components/side-cart";
import { Grid } from "~/components/grid";
import { useAuth } from "~/context/auth";
import { useFeatureModal } from "~/context/feature-modal";
import { useToast } from "~/context/toast";
import {
    BUILTIN_FEATURE_IDS,
    executeSideActionFeature,
    fetchFeatureInstances,
    fetchFeatureManifests,
    fetchSideActionSlots,
    formatFeatureRef,
    getAuthHeaders,
    resolveItemPriceForCart,
    type CartPatch,
    type FeatureInstance,
    type FeatureManifest,
    type SideActionSlot,
} from "~/features";

const FALLBACK_SIDE_ACTIONS: SideActionSlot[] = [
    {
        id: "fallback-discount",
        label: "10% Discount",
        ref: formatFeatureRef("action", BUILTIN_FEATURE_IDS.cartDiscountAction),
        order: 0,
        variant: "primary",
    },
    {
        id: "fallback-void",
        label: "Void Cart",
        ref: formatFeatureRef("action", BUILTIN_FEATURE_IDS.voidCartAction),
        order: 1,
        variant: "danger",
    },
];

interface PaymentSummary {
    amountCents: number;
    subtotalDollars: number;
    discountDollars: number;
    totalDollars: number;
    lineTotals: Array<{
        itemId: string;
        name: string;
        quantity: number;
        unitPrice: number;
        totalPrice: number;
        isFeature: boolean;
        displayLabel?: string;
    }>;
}

function Store() {
    const { token } = useAuth();
    const modal = useFeatureModal();
    const { pushToast } = useToast();

    const [cartItems, setCartItems] = useState<CartItem[]>([]);
    const [sampleItems, setSampleItems] = useState<Item[]>([]);
    const [showPayScreen, setShowPayScreen] = useState(false);
    const [paymentSummary, setPaymentSummary] = useState<PaymentSummary | null>(null);
    const [paymentState, setPaymentState] = useState<string>("Initializing payment...");
    const [activeCartKey, setActiveCartKey] = useState<string | null>(null);
    const [discount, setDiscount] = useState<CartDiscount | null>(null);
    const [manifests, setManifests] = useState<FeatureManifest[]>([]);
    const [instances, setInstances] = useState<FeatureInstance[]>([]);
    const [sideActions, setSideActions] = useState<SideActionSlot[]>(FALLBACK_SIDE_ACTIONS);

    const featureCache = useMemo(
        () => ({ manifests, instances }),
        [manifests, instances]
    );

    useEffect(() => {
        if (!token) return;
        let cancelled = false;

        fetch("http://localhost:3000/items", {
            headers: getAuthHeaders(),
        })
            .then((response) => (response.ok ? response.json() : []))
            .then((items) => {
                if (!cancelled && Array.isArray(items)) {
                    setSampleItems(items as Item[]);
                }
            })
            .catch((error) => {
                console.error("Failed to fetch items:", error);
            });

        void Promise.all([
            fetchFeatureManifests(),
            fetchFeatureInstances(),
            fetchSideActionSlots(),
        ])
            .then(([loadedManifests, loadedInstances, loadedActions]) => {
                if (cancelled) return;
                setManifests(loadedManifests);
                setInstances(loadedInstances);
                if (loadedActions.length > 0) {
                    setSideActions(loadedActions);
                }
            })
            .catch((error) => {
                console.error("Failed to load feature metadata:", error);
            });

        return () => {
            cancelled = true;
        };
    }, [token]);

    const subtotal = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const discountAmount = discount
        ? Math.round(subtotal * (discount.percent / 100) * 100) / 100
        : 0;
    const totalAmount = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);

    async function addToCart(item: Item) {
        const resolved = await resolveItemPriceForCart(item, featureCache, modal);
        if (resolved.cancelled) {
            return;
        }
        if (resolved.error || resolved.unitPrice === undefined) {
            pushToast(resolved.error ?? "Failed to resolve item price", "error");
            return;
        }

        const addedQuantity = item.quantity ?? 1;
        const inputSignature = resolved.featureInput ? JSON.stringify(resolved.featureInput) : "";
        const cartKey = inputSignature ? `${item.id}::${inputSignature}` : String(item.id);

        setCartItems((previousItems) => {
            if (previousItems.find((i) => i.cartKey === cartKey)) {
                return previousItems.map((i) =>
                    i.cartKey === cartKey ? { ...i, quantity: i.quantity + addedQuantity } : i
                );
            }

            return [
                ...previousItems,
                {
                    cartKey,
                    id: item.id,
                    name: item.name,
                    quantity: addedQuantity,
                    price: resolved.unitPrice!,
                    priceRef: resolved.priceRef,
                    priceDisplayLabel: resolved.displayLabel,
                    featureInput: resolved.featureInput,
                },
            ];
        });
    }

    function updateQuantity(cartKey: string, delta: number) {
        setCartItems((previousItems) =>
            previousItems
                .map((item) => {
                    if (item.cartKey === cartKey) {
                        const newQuantity = item.quantity + delta;
                        if (newQuantity <= 0) {
                            return null;
                        }
                        return { ...item, quantity: newQuantity };
                    }
                    return item;
                })
                .filter((item): item is CartItem => item !== null)
        );
    }

    function removeItem(cartKey: string) {
        setCartItems((previousItems) => previousItems.filter((item) => item.cartKey !== cartKey));
    }

    function applyCartPatch(patch: CartPatch) {
        if (patch.clearCart) {
            setCartItems([]);
            setDiscount(null);
            setActiveCartKey(null);
            return;
        }
        if (patch.discountPercent !== undefined) {
            setDiscount({
                percent: patch.discountPercent,
                amount: patch.discountAmount ?? 0,
                label: patch.discountLabel ?? `${patch.discountPercent}% Discount`,
            });
        }
    }

    async function handleActionClick(slot: SideActionSlot) {
        await executeSideActionFeature(
            slot,
            {
                cart: cartItems.map((line) => ({
                    itemId: String(line.id),
                    name: line.name,
                    quantity: line.quantity,
                    unitPrice: line.price,
                    priceRef: line.priceRef,
                    featureInput: line.featureInput,
                })),
                activeItemId: activeCartKey,
                applyCartPatch,
                notify: (msg, isError) => pushToast(msg, isError ? "error" : "success"),
                modal,
            },
            featureCache
        );
    }

    async function handlePayNow() {
        if (cartItems.length === 0) return;
        setShowPayScreen(true);
        setPaymentSummary(null);
        setPaymentState("Computing authoritative server total...");

        try {
            const intent = await fetch("http://localhost:3000/tx/new", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...getAuthHeaders(),
                },
                body: JSON.stringify({
                    items: cartItems.map((line) => ({
                        itemId: String(line.id),
                        quantity: line.quantity,
                        featureInput: line.featureInput,
                    })),
                    discountPercent: discount?.percent ?? 0,
                }),
            });

            const intentData = (await intent.json().catch(() => ({}))) as {
                data?: string;
                reader_id?: string;
                summary?: PaymentSummary;
                error?: string;
            };

            if (!intent.ok || !intentData.data) {
                setShowPayScreen(false);
                pushToast(intentData.error ?? "Failed to initialize transaction", "error");
                return;
            }

            if (intentData.summary) {
                setPaymentSummary(intentData.summary);
            }
            setPaymentState("Waiting for card terminal...");

            await fetch("http://localhost:3000/tx/simulate", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...getAuthHeaders(),
                },
                body: JSON.stringify({
                    payment_intent_id: intentData.data,
                    card_number: "4242424242424242",
                    reader_id: intentData.reader_id,
                }),
            });

            setPaymentState("Capturing payment...");
            const processResponse = await fetch("http://localhost:3000/tx/process", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...getAuthHeaders(),
                },
                body: JSON.stringify({
                    payment_intent_id: intentData.data,
                    reader_id: intentData.reader_id,
                }),
            });

            if (!processResponse.ok) {
                const err = (await processResponse.json().catch(() => ({}))) as { error?: string };
                pushToast(err.error ?? "Payment capture failed", "error");
                setShowPayScreen(false);
                return;
            }

            setPaymentState("Payment approved!");
            pushToast("Payment completed successfully", "success");

            setTimeout(() => {
                setShowPayScreen(false);
                setCartItems([]);
                setDiscount(null);
            }, 2200);
        } catch {
            setShowPayScreen(false);
            pushToast("Network error while processing payment", "error");
        }
    }

    function PayScreen() {
        return (
            <section
                className="flex flex-col items-center justify-center bg-slate-50 p-6 overflow-y-auto"
                id="pay-screen"
                style={{ gridColumn: 2, gridRow: "1 / -1" }}
            >
                <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-lg p-6 space-y-5">
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-xl font-bold text-slate-900">Terminal Checkout</h2>
                            <p className="text-xs text-slate-500 mt-0.5">{paymentState}</p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                            Server Verified
                        </span>
                    </div>

                    {paymentSummary && (
                        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-sm">
                            {paymentSummary.lineTotals.map((line, idx) => (
                                <div key={`${line.itemId}-${idx}`} className="flex justify-between gap-2">
                                    <span className="text-slate-700 truncate">
                                        {line.name} ×{line.quantity}
                                        {line.displayLabel ? ` (${line.displayLabel})` : ""}
                                    </span>
                                    <span className="font-semibold tabular-nums text-slate-900">
                                        ${line.totalPrice.toFixed(2)}
                                    </span>
                                </div>
                            ))}
                            <div className="border-t border-slate-200 pt-2 mt-2 flex justify-between font-bold text-base text-slate-900">
                                <span>Authoritative Total</span>
                                <span className="tabular-nums">${paymentSummary.totalDollars.toFixed(2)}</span>
                            </div>
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={() => setShowPayScreen(false)}
                        className="w-full py-2.5 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                    >
                        Back to Register
                    </button>
                </div>
            </section>
        );
    }

    return (
        <div id="top-container" className="h-full">
            <Grid>
                <SideCart
                    items={cartItems}
                    discount={discount}
                    updateQuantity={updateQuantity}
                    removeItem={removeItem}
                    onActiveItemChange={setActiveCartKey}
                />
                <SideActions
                    actions={sideActions}
                    totalAmount={totalAmount}
                    hasCartItems={cartItems.length > 0}
                    featureCache={featureCache}
                    onActionClick={handleActionClick}
                    handlePayNow={handlePayNow}
                />
                {showPayScreen ? (
                    <PayScreen />
                ) : (
                    <ItemsAvailable
                        items={sampleItems}
                        addToCart={addToCart}
                        featureCache={featureCache}
                    />
                )}
            </Grid>
        </div>
    );
}

export { Store };
