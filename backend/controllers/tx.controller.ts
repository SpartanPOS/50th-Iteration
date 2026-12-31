import { log } from "../index";
import { Controller, Get, Post } from "../decorator";
import type { ITX } from "../model/tx.model";
import { kafka } from "../events/kafka";
import { randomUUIDv7 } from "bun";
import type { Producer } from "kafkajs";
import { Partitioners } from "kafkajs";
import { Stripe } from "stripe";
import { error } from "console";
import { BaseController } from "./primitives/base.controller";
import { items as itemCatalog } from "../model/items.model.ts";
import { getRequestAuth, type AuthContext } from "../auth/middleware.ts";
import { evaluatePermission } from "../auth/permissions.ts";
import { FeatureError, FeatureForbiddenError, resolveItemPrice } from "../features/index.ts";

export interface TxCartItemInput {
    itemId: string;
    quantity?: number;
    featureInput?: Record<string, unknown>;
}

export interface ComputedTxTotal {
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

let _stripe: Stripe | null = null;
function getStripe(): Stripe {
    if (!_stripe) {
        const key = process.env.STRIPE_SECRET_KEY;
        if (!key) {
            throw new Error("STRIPE_SECRET_KEY is not configured");
        }
        _stripe = new Stripe(key, { typescript: true });
    }
    return _stripe;
}


@Controller('/tx')
export class TXController extends BaseController {
    private _readerIdPromise: Promise<string> | null = null;

    constructor() {
        super({ topic: 'tx' });
    }

    get readerId(): Promise<string> {
        if (!this._readerIdPromise) {
            this._readerIdPromise = getStripe().terminal.readers.list({ limit: 1 }).then((readers) => {
                if (!readers || readers.data.length === 0) {
                    throw new Error("No readers found");
                }
                return readers.data[0]?.id || "";
            }).catch((error) => {
                log.error("Error fetching reader ID: " + error);
                this._readerIdPromise = null;
                throw new Error("Error fetching reader ID: " + error);
            });
        }
        return this._readerIdPromise;
    }

    protected transactions = new Map<string, any>();

    /**
     * Authoritatively computes transaction totals on the backend by resolving every
     * item's fixed price or `feat:price:<uuid>` module ref.
     */
    async computeAuthoritativeTotal(
        cartItems: TxCartItemInput[],
        discountPercent: number = 0,
        auth: AuthContext | null = null
    ): Promise<ComputedTxTotal> {
        if (discountPercent > 0) {
            if (!auth || !evaluatePermission(auth.effectivePermissions, "tx:discount")) {
                throw new FeatureForbiddenError(
                    "Missing 'tx:discount' permission to apply transaction discount"
                );
            }
        }

        const clampedDiscount = Math.min(100, Math.max(0, Number(discountPercent) || 0));
        const lineTotals: ComputedTxTotal["lineTotals"] = [];
        let subtotalDollars = 0;

        for (const entry of cartItems) {
            const catalogItem = await itemCatalog.getById(String(entry.itemId));
            if (!catalogItem) {
                throw new FeatureError(
                    `Item '${entry.itemId}' not found while computing transaction total`,
                    404,
                    "ITEM_NOT_FOUND"
                );
            }

            const quantity =
                typeof entry.quantity === "number" && entry.quantity > 0 ? entry.quantity : 1;

            const resolved = await resolveItemPrice(catalogItem.price, {
                itemId: catalogItem.id,
                itemName: catalogItem.name,
                quantity,
                input: entry.featureInput,
                auth,
            });

            subtotalDollars += resolved.totalPrice;
            lineTotals.push({
                itemId: catalogItem.id,
                name: catalogItem.name,
                quantity,
                unitPrice: resolved.unitPrice,
                totalPrice: resolved.totalPrice,
                isFeature: resolved.isFeature,
                displayLabel: resolved.displayLabel,
            });
        }

        subtotalDollars = Math.round(subtotalDollars * 100) / 100;
        const discountDollars = Math.round(subtotalDollars * (clampedDiscount / 100) * 100) / 100;
        const totalDollars = Math.max(0, Math.round((subtotalDollars - discountDollars) * 100) / 100);
        const amountCents = Math.round(totalDollars * 100);

        return {
            amountCents,
            subtotalDollars,
            discountDollars,
            totalDollars,
            lineTotals,
        };
    }

    async newTx(amountCents: number = 1000): Promise<string> {
        const safeAmount = Number.isFinite(amountCents) && amountCents > 0 ? Math.round(amountCents) : 1000;

        let intent = await getStripe().paymentIntents.create({
            amount: safeAmount,
            currency: 'usd',
            payment_method_types: ['card_present'],
            capture_method: 'automatic',
            payment_method_options: {
                card_present: {
                    capture_method: 'manual_preferred'
                }
            }
        });

        try {
            let producer: any = kafka.producer({
                transactionalId: intent.id,
            });
            await producer.connect();

            this.transactions.set(intent.id, producer)
            return intent.id
        } catch (error) {
            log.error('Error creating new transaction: ' + error);
            return "" + error
        }
    }

    @Post("/new", "tx:create")
    async getNewTx(req: Request): Promise<Response> {
        try {
            const body = await req.json().catch(() => null) as {
                amount?: number;
                items?: TxCartItemInput[];
                discountPercent?: number;
            } | null;

            let amountCents = body?.amount ?? 1000;
            let computed: ComputedTxTotal | null = null;

            if (Array.isArray(body?.items) && body.items.length > 0) {
                const auth = getRequestAuth(req);
                computed = await this.computeAuthoritativeTotal(
                    body.items,
                    body.discountPercent ?? 0,
                    auth
                );
                amountCents = computed.amountCents;
            }

            const txId = await this.newTx(amountCents);
            return Response.json(
                {
                    success: true,
                    data: txId,
                    amountCents,
                    ...(computed ? { summary: computed } : {}),
                },
                { status: 200 }
            );
        } catch (error) {
            if (error instanceof FeatureError) {
                return Response.json(
                    {
                        error: error.message,
                        code: error.code,
                        ...(error.details ? { details: error.details } : {}),
                    },
                    { status: error.statusCode }
                );
            }
            log.error('Error creating transaction: ' + error);
            return new Response("Internal Server Error", { status: 500 });
        }
    }

    @Post("/process", "tx:process")
    async processTx(req: Request): Promise<Response> {
        const data = await req.json() as { payment_intent_id: string, reader_id: string };
        log.withMetadata({ data }).trace('Processing transaction');
        var attempt = 0;
        const tries = 3;
        while (true) {
                attempt++;
                try {
                const reader = await getStripe().terminal.readers.processPaymentIntent(
                    await this.readerId,
                    { payment_intent: data.payment_intent_id }
                );
                let currentReader = reader;
                const deadline = Date.now() + 120_000;

                while (
                    currentReader.action?.status === "in_progress" &&
                    Date.now() < deadline
                ) {
                    await Bun.sleep(1000);

                    const updatedReader =
                        await getStripe().terminal.readers.retrieve(await this.readerId);

                    if (!("action" in updatedReader)) {
                        return Response.json({ error: "Reader was deleted" }, { status: 502 });
                    }

                    currentReader = updatedReader;
                }

                if (currentReader.action?.status !== "succeeded") {
                    return Response.json(
                        { success: false, reader: currentReader },
                        { status: 502 }
                    );
                }
                await getStripe().paymentIntents.capture(data.payment_intent_id);
                return Response.json(
                    { success: true, reader: currentReader },
                    { status: 200 }
                );
            } catch (error) {
                const stripeError = error as { code?: string; message?: string };
                const errorMessage = stripeError.message ?? String(error);
                log.error(errorMessage);
                switch (stripeError.code) {
                    case "terminal_reader_timeout":
                    // Temporary networking blip, automatically retry a few times.
                        if (attempt == tries) {
                            return Response.json({ error: errorMessage }, { status: 500 });
                        }
                        break;
                    case "terminal_reader_offline":
                    // Reader is offline and won't respond to API requests. Make sure the reader is powered on
                    // and connected to the internet before retrying.
                        return Response.json({ error: errorMessage }, { status: 500 });
                    case "intent_invalid_state":
                    // Check PaymentIntent status because it's not ready to be processed. It might have been already
                    // successfully processed or canceled.
                        const paymentIntent = await getStripe().paymentIntents.retrieve(
                            data.payment_intent_id
                        );
                        console.log(
                            "PaymentIntent is already in " + paymentIntent.status + " state."
                        );
                        return Response.json({ error: errorMessage }, { status: 500 });
                    default:
                        return Response.json({ error: errorMessage }, { status: 500 });
            }
            }
        }
    }

    @Post("/simulate", "tx:simulate")
    async simulateTx(req: Request): Promise<Response> {
        if (process.env.NODE_ENV === "production") {
            return Response.json(
                { error: "Transaction simulation is disabled in production" },
                { status: 403 }
            );
        }
        const data = await req.json() as { payment_intent_id: string, card_number: string, reader_id: string };
        const reader = await getStripe().testHelpers.terminal.readers.presentPaymentMethod(
        await this.readerId,
        {
        card_present: {
            number: data.card_number,
        },
        type: "card_present",
        }

    );
            return Response.json({ success: true, reader }, { status: 200 })
}
    
    

}
