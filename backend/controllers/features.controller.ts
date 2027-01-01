import { z } from "zod";
import { Controller, Delete, Get, Post, Put } from "../decorator.ts";
import { BaseController } from "./primitives/base.controller.ts";
import { getRequestAuth } from "../auth/middleware.ts";
import { log } from "../logger.ts";
import {
    DEFAULT_SIDE_ACTION_SLOTS,
    FeatureError,
    dispatchFeature,
    featureInstanceStore,
    featureRefSchema,
    featureRegistry,
    isFeatureKind,
    parseFeatureRef,
    type FeatureKind,
    type SideActionSlot,
} from "../features/index.ts";

const createInstanceSchema = z.object({
    id: z.string().optional(),
    featureId: z.string().min(1),
    name: z.string().min(1).max(100),
    config: z.record(z.string(), z.unknown()).optional(),
    enabled: z.boolean().optional(),
});

const updateInstanceSchema = z.object({
    name: z.string().min(1).max(100).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    enabled: z.boolean().optional(),
});

const dispatchSchema = z.object({
    ref: featureRefSchema(),
    expectedKind: z.enum(["price", "action", "discount", "payment"]).optional(),
    context: z.record(z.string(), z.unknown()).optional(),
    input: z.record(z.string(), z.unknown()).optional(),
});

const sideActionSlotsSchema = z.array(
    z.object({
        id: z.string().optional(),
        label: z.string().min(1).max(64),
        ref: featureRefSchema("action"),
        order: z.number().int().min(0).optional(),
        variant: z.enum(["default", "danger", "primary"]).optional(),
    })
);

function handleFeatureError(error: unknown, fallbackMessage: string): Response {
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

    log.error(`${fallbackMessage}: ${String(error)}`);
    return Response.json({ error: "Internal Server Error" }, { status: 500 });
}

function getKindFilter(req: Request): FeatureKind | undefined | null {
    const kind = new URL(req.url).searchParams.get("kind");
    if (!kind) return undefined;
    if (!isFeatureKind(kind)) return null;
    return kind;
}

@Controller("/features")
export class FeatureController extends BaseController {
    constructor() {
        super({ topic: "features" });
    }

    @Get("/", "features:read")
    async listFeatures(req: Request): Promise<Response> {
        const kind = getKindFilter(req);
        if (kind === null) {
            return Response.json({ error: "Invalid feature kind filter" }, { status: 400 });
        }
        const includeDisabled = new URL(req.url).searchParams.get("includeDisabled") === "true";
        const manifests = featureRegistry.listPublicManifests(kind, { includeDisabled });
        return Response.json({ success: true, data: manifests }, { status: 200 });
    }

    @Get("/instances", "features:read")
    async listInstances(req: Request): Promise<Response> {
        const kind = getKindFilter(req);
        if (kind === null) {
            return Response.json({ error: "Invalid feature kind filter" }, { status: 400 });
        }
        try {
            const instances = await featureInstanceStore.list(kind);
            return Response.json({ success: true, data: instances }, { status: 200 });
        } catch (error) {
            return handleFeatureError(error, "Error listing feature instances");
        }
    }

    @Post("/instances", "features:write")
    async createInstance(req: Request): Promise<Response> {
        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = createInstanceSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid feature instance payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const auth = getRequestAuth(req);
            const instance = await featureInstanceStore.create(
                parsed.data,
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "feature.instance.create",
                    value: JSON.stringify({
                        id: instance.id,
                        ref: instance.ref,
                        featureId: instance.featureId,
                        kind: instance.kind,
                        name: instance.name,
                        touchedBy: instance.touchedBy,
                    }),
                },
            ]);

            return Response.json(
                { success: true, data: instance, ref: instance.ref },
                { status: 201 }
            );
        } catch (error) {
            return handleFeatureError(error, "Error creating feature instance");
        }
    }

    @Put("/instances/:id", "features:write")
    async updateInstance(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing instance id" }, { status: 400 });
        }

        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = updateInstanceSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid feature instance update payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const auth = getRequestAuth(req);
            const updated = await featureInstanceStore.update(
                id,
                parsed.data,
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "feature.instance.update",
                    value: JSON.stringify({
                        id: updated.id,
                        ref: updated.ref,
                        enabled: updated.enabled,
                        touchedBy: updated.touchedBy,
                    }),
                },
            ]);

            return Response.json({ success: true, data: updated }, { status: 200 });
        } catch (error) {
            return handleFeatureError(error, "Error updating feature instance");
        }
    }

    @Delete("/instances/:id", "features:delete")
    async deleteInstance(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing instance id" }, { status: 400 });
        }

        try {
            const deleted = await featureInstanceStore.delete(id);
            if (!deleted) {
                return Response.json({ error: "Feature instance not found" }, { status: 404 });
            }

            const auth = getRequestAuth(req);
            await this.kafka([
                {
                    key: "feature.instance.delete",
                    value: JSON.stringify({ id, touchedBy: auth?.user.id ?? "system" }),
                },
            ]);

            return Response.json({ success: true, message: "Feature instance deleted" }, { status: 200 });
        } catch (error) {
            return handleFeatureError(error, "Error deleting feature instance");
        }
    }

    @Get("/actions", "features:read")
    async getActionLayout(_req: Request): Promise<Response> {
        try {
            const stored = await featureInstanceStore.getActionLayout();
            const slots = stored.length > 0 ? stored : DEFAULT_SIDE_ACTION_SLOTS;
            return Response.json({ success: true, data: slots }, { status: 200 });
        } catch (error) {
            return handleFeatureError(error, "Error loading side action layout");
        }
    }

    @Put("/actions", "features:write")
    async saveActionLayout(req: Request): Promise<Response> {
        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = sideActionSlotsSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid side actions layout", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const slots: SideActionSlot[] = parsed.data.map((slot, index) => ({
                id: slot.id ?? "",
                label: slot.label,
                ref: slot.ref,
                order: slot.order ?? index,
                variant: slot.variant ?? "default",
            }));

            const saved = await featureInstanceStore.setActionLayout(slots);
            return Response.json({ success: true, data: saved }, { status: 200 });
        } catch (error) {
            return handleFeatureError(error, "Error saving side action layout");
        }
    }

    @Post("/dispatch", "features:execute")
    async dispatch(req: Request): Promise<Response> {
        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = dispatchSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid feature dispatch payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const refInfo = parseFeatureRef(parsed.data.ref);
            if (!refInfo) {
                return Response.json({ error: "Invalid feature reference" }, { status: 400 });
            }

            const expectedKind = parsed.data.expectedKind ?? refInfo.kind;
            const auth = getRequestAuth(req);
            const baseContext = parsed.data.context ?? {};

            const outcome = await dispatchFeature(parsed.data.ref, expectedKind, {
                cart: [],
                quantity: 1,
                ...baseContext,
                input: parsed.data.input ?? (baseContext.input as Record<string, unknown> | undefined),
                auth,
            } as any);

            await this.kafka([
                {
                    key: `feature.dispatch.${outcome.kind}`,
                    value: JSON.stringify({
                        ref: outcome.ref,
                        featureId: outcome.featureId,
                        featureSlug: outcome.featureSlug,
                        instanceId: outcome.instanceId,
                        exportName: outcome.exportName,
                        userId: auth?.user.id ?? null,
                    }),
                },
            ]);

            return Response.json({ success: true, data: outcome }, { status: 200 });
        } catch (error) {
            return handleFeatureError(error, "Error dispatching feature");
        }
    }
}
