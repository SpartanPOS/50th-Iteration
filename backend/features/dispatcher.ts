import { evaluatePermissions } from "../auth/permissions.ts";
import { publishAuditEvent, type AuditOperation } from "../events/audit.ts";
import {
    FeatureConfigError,
    FeatureDisabledError,
    FeatureError,
    FeatureForbiddenError,
    FeatureKindMismatchError,
    FeatureNotFoundError,
    isFeatureRef,
    parseFeatureRef,
    type BackendFeatureDefinition,
    type FeatureContextMap,
    type FeatureHandler,
    type FeatureInstanceRecord,
    type FeatureKind,
    type FeatureRef,
    type FeatureResultMap,
    type ParsedFeatureRef,
    type PriceContext,
    type PriceResult,
    type Resolvable,
} from "./contracts.ts";
import { featureInstanceStore, type FeatureInstanceStore } from "./instance.store.ts";
import { featureRegistry, type FeatureRegistry } from "./registry.ts";

export interface DispatchOptions {
    registry?: FeatureRegistry;
    instanceStore?: FeatureInstanceStore;
    /** Skip feature-level RBAC check (only for trusted internal system calls/tests) */
    skipAuthCheck?: boolean;
}

export interface ResolvedFeatureTarget<K extends FeatureKind = FeatureKind> {
    parsed: ParsedFeatureRef<K>;
    feature: BackendFeatureDefinition<K, any>;
    instance: FeatureInstanceRecord | null;
    config: Record<string, unknown>;
    exportFn: FeatureHandler<K, any>;
}

export interface DispatchOutcome<K extends FeatureKind = FeatureKind> {
    ref: FeatureRef<K>;
    kind: K;
    featureId: string;
    featureSlug: string;
    instanceId: string | null;
    exportName: string;
    result: FeatureResultMap[K];
}

export type ResolveOrValueResult<TValue, K extends FeatureKind> =
    | { isFeature: false; value: TValue }
    | { isFeature: true; dispatch: DispatchOutcome<K>; value: FeatureResultMap[K] };

/**
 * Resolves a `feat:<kind>:<uuid>[#<exportName>]` reference against:
 *   1. Configured FeatureInstance records in Redis (two-tier lookup), then
 *   2. Static FeatureDefinitions in the FeatureRegistry.
 */
export async function resolveFeatureTarget<K extends FeatureKind>(
    ref: string,
    expectedKind?: K,
    options: DispatchOptions = {}
): Promise<ResolvedFeatureTarget<K>> {
    const parsedAny = parseFeatureRef(ref);
    if (!parsedAny) {
        throw new FeatureError(`Invalid feature reference '${ref}'`, 400, "INVALID_FEATURE_REF");
    }

    if (expectedKind !== undefined && parsedAny.kind !== expectedKind) {
        throw new FeatureKindMismatchError(expectedKind, parsedAny.kind, { ref });
    }

    const parsed = parsedAny as ParsedFeatureRef<K>;
    const registry = options.registry ?? featureRegistry;
    const store = options.instanceStore ?? featureInstanceStore;

    // Tier 1: Look up configured instance by UUID
    const instance = await store.getById(parsed.uuid);
    let feature: BackendFeatureDefinition<any, any> | undefined;
    let rawConfig: unknown;

    if (instance) {
        if (!instance.enabled) {
            throw new FeatureDisabledError(`Feature instance '${instance.name}' is disabled`, {
                instanceId: instance.id,
                ref,
            });
        }
        if (instance.kind !== parsed.kind) {
            throw new FeatureKindMismatchError(parsed.kind, instance.kind, {
                instanceId: instance.id,
                ref,
            });
        }
        feature = registry.get(instance.featureId);
        if (!feature) {
            throw new FeatureNotFoundError(
                `Feature definition '${instance.featureId}' referenced by instance '${instance.id}' is not registered`,
                { instanceId: instance.id, featureId: instance.featureId }
            );
        }
        if (!registry.isFeatureEnabled(feature.id)) {
            throw new FeatureDisabledError(
                `Module providing feature '${feature.slug}' is disabled`,
                { instanceId: instance.id, featureId: feature.id, ref }
            );
        }
        rawConfig = instance.config;
    } else {
        // Tier 2: Direct static feature UUID lookup
        feature = registry.get(parsed.uuid);
        if (!feature) {
            throw new FeatureNotFoundError(`Feature or instance '${parsed.uuid}' not found`, {
                uuid: parsed.uuid,
                ref,
            });
        }
        if (!registry.isFeatureEnabled(feature.id)) {
            throw new FeatureDisabledError(
                `Module providing feature '${feature.slug}' is disabled`,
                { featureId: feature.id, ref }
            );
        }
        if (feature.kind !== parsed.kind) {
            throw new FeatureKindMismatchError(parsed.kind, feature.kind, {
                featureId: feature.id,
                ref,
            });
        }
        rawConfig = registry.getEffectiveDefaultConfig(feature.id);
    }

    const parsedConfig = feature.configSchema.safeParse(rawConfig);
    if (!parsedConfig.success) {
        throw new FeatureConfigError(
            `Feature '${feature.slug}' configuration failed validation`,
            { issues: parsedConfig.error.issues, ref }
        );
    }

    const exportFn = feature.exports[parsed.exportName];
    if (typeof exportFn !== "function") {
        throw new FeatureNotFoundError(
            `Export '${parsed.exportName}' not found on feature '${feature.slug}'`,
            { featureId: feature.id, exportName: parsed.exportName }
        );
    }

    return {
        parsed,
        feature: feature as BackendFeatureDefinition<K, any>,
        instance,
        config: parsedConfig.data as Record<string, unknown>,
        exportFn,
    };
}

function featureKindToOperation(kind: FeatureKind): AuditOperation {
    return kind === "action" || kind === "payment" ? "write" : "read";
}

/**
 * Resolves, authorizes (RBAC), invokes, and audits a feature reference.
 */
export async function dispatchFeature<K extends FeatureKind>(
    ref: FeatureRef<K> | string,
    expectedKind: K,
    context: FeatureContextMap[K],
    options: DispatchOptions = {}
): Promise<DispatchOutcome<K>> {
    const startTime = performance.now();
    const target = await resolveFeatureTarget(ref, expectedKind, options);
    const operation = featureKindToOperation(expectedKind);
    const featureMeta = {
        ref: target.parsed.raw,
        kind: expectedKind,
        featureId: target.feature.id,
        featureSlug: target.feature.slug,
        instanceId: target.instance?.id ?? null,
        exportName: target.parsed.exportName,
    };

    const writePayload =
        operation === "write"
            ? {
                  input: context.input ?? null,
                  ...("activeItemId" in context ? { activeItemId: context.activeItemId ?? null } : {}),
                  ...("cart" in context && Array.isArray(context.cart) ? { cartCount: context.cart.length } : {}),
                  ...("amountCents" in context ? { amountCents: context.amountCents, currency: context.currency } : {}),
              }
            : undefined;

    const requiredPermissions = target.feature.requiredPermissions ?? [];
    if (!options.skipAuthCheck && requiredPermissions.length > 0) {
        const auth = context.auth;
        if (!auth) {
            const err = new FeatureForbiddenError(
                `Authentication required to execute feature '${target.feature.slug}'`,
                { requiredPermissions }
            );
            await publishAuditEvent({
                source: "feature",
                auth: null,
                action: {
                    name: `feature.dispatch.${target.feature.slug}`,
                    operation,
                    requiredPermissions,
                    feature: featureMeta,
                },
                ...(operation === "write" ? { payload: writePayload } : {}),
                outcome: {
                    status: "denied",
                    statusCode: 403,
                    durationMs: parseFloat((performance.now() - startTime).toFixed(3)),
                    error: err.message,
                },
            });
            throw err;
        }
        const mode = target.feature.permissionMode ?? "all";
        const allowed = evaluatePermissions(auth.effectivePermissions, requiredPermissions, mode);
        if (!allowed) {
            const err = new FeatureForbiddenError(
                `Missing required permission(s) to execute feature '${target.feature.slug}'`,
                { requiredPermissions, mode }
            );
            await publishAuditEvent({
                source: "feature",
                auth,
                action: {
                    name: `feature.dispatch.${target.feature.slug}`,
                    operation,
                    requiredPermissions,
                    feature: featureMeta,
                },
                ...(operation === "write" ? { payload: writePayload } : {}),
                outcome: {
                    status: "denied",
                    statusCode: 403,
                    durationMs: parseFloat((performance.now() - startTime).toFixed(3)),
                    error: err.message,
                },
            });
            throw err;
        }
    }

    try {
        const result = await target.exportFn(context, target.config);
        const durationMs = parseFloat((performance.now() - startTime).toFixed(3));

        await publishAuditEvent({
            source: "feature",
            auth: context.auth ?? null,
            action: {
                name: `feature.dispatch.${target.feature.slug}`,
                operation,
                requiredPermissions,
                feature: featureMeta,
            },
            ...(operation === "write" ? { payload: writePayload } : {}),
            outcome: {
                status: "success",
                statusCode: 200,
                durationMs,
            },
        });

        return {
            ref: target.parsed.raw,
            kind: expectedKind,
            featureId: target.feature.id,
            featureSlug: target.feature.slug,
            instanceId: target.instance?.id ?? null,
            exportName: target.parsed.exportName,
            result,
        };
    } catch (error) {
        const durationMs = parseFloat((performance.now() - startTime).toFixed(3));
        const statusCode = error instanceof FeatureError ? error.statusCode : 500;
        const message = error instanceof Error ? error.message : String(error);

        await publishAuditEvent({
            source: "feature",
            auth: context.auth ?? null,
            action: {
                name: `feature.dispatch.${target.feature.slug}`,
                operation,
                requiredPermissions,
                feature: featureMeta,
            },
            ...(operation === "write" ? { payload: writePayload } : {}),
            outcome: {
                status: statusCode === 403 ? "denied" : "error",
                statusCode,
                durationMs,
                error: message,
            },
        });

        throw error;
    }
}

/**
 * Generic slot resolver: returns literal values unchanged, or dispatches when a `feat:` preamble is detected.
 */
export async function resolveOrValue<TValue, K extends FeatureKind>(
    value: Resolvable<TValue, K>,
    expectedKind: K,
    context: FeatureContextMap[K],
    options: DispatchOptions = {}
): Promise<ResolveOrValueResult<TValue, K>> {
    if (typeof value === "string" && value.startsWith("feat:")) {
        const dispatch = await dispatchFeature(value, expectedKind, context, options);
        return {
            isFeature: true,
            dispatch,
            value: dispatch.result,
        };
    }

    return {
        isFeature: false,
        value: value as TValue,
    };
}

/**
 * Convenience helper for `Item.price`: normalizes both fixed numeric prices and `feat:price:<uuid>`
 * into a uniform `PriceResult`.
 */
export async function resolveItemPrice(
    price: Resolvable<number, "price">,
    context: PriceContext,
    options: DispatchOptions = {}
): Promise<PriceResult & { isFeature: boolean; ref?: FeatureRef<"price"> }> {
    const quantity = Number.isFinite(context.quantity) && context.quantity > 0 ? context.quantity : 1;

    if (typeof price === "string" && price.startsWith("feat:")) {
        const outcome = await dispatchFeature(price, "price", { ...context, quantity }, options);
        return {
            ...outcome.result,
            isFeature: true,
            ref: outcome.ref,
        };
    }

    const unitPrice = typeof price === "number" ? price : Number(price);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new FeatureError(`Invalid numeric item price: ${String(price)}`, 400, "INVALID_PRICE");
    }

    const totalPrice = Math.round(unitPrice * quantity * 100) / 100;
    return {
        unitPrice,
        totalPrice,
        isFeature: false,
    };
}
