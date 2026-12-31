import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
    featureRefSchema,
    formatFeatureRef,
    isFeatureRef,
    parseFeatureRef,
    resolvableSchema,
} from "../contracts.ts";
import {
    deserializeItemPrice,
    itemPriceSchema,
    serializeItemPrice,
} from "../../model/item.model.ts";

const SAMPLE_UUID = "550e8400-e29b-41d4-a716-446655440000";

describe("Feature preamble & reference contracts", () => {
    test("parses valid feat:<kind>:<uuid> and optional #exportName", () => {
        const defaultParsed = parseFeatureRef(`feat:price:${SAMPLE_UUID}`);
        expect(defaultParsed).toEqual({
            raw: `feat:price:${SAMPLE_UUID}`,
            kind: "price",
            uuid: SAMPLE_UUID,
            exportName: "default",
        });

        const namedParsed = parseFeatureRef(`feat:price:${SAMPLE_UUID.toUpperCase()}#preview`, "price");
        expect(namedParsed).toEqual({
            raw: `feat:price:${SAMPLE_UUID.toUpperCase()}#preview`,
            kind: "price",
            uuid: SAMPLE_UUID,
            exportName: "preview",
        });
    });

    test("never collides with bare entity UUIDs or malformed refs", () => {
        expect(isFeatureRef(SAMPLE_UUID)).toBe(false);
        expect(isFeatureRef(`mod:price:${SAMPLE_UUID}`)).toBe(false);
        expect(isFeatureRef(`feat:unknown:${SAMPLE_UUID}`)).toBe(false);
        expect(isFeatureRef("feat:price:not-a-uuid")).toBe(false);
        expect(isFeatureRef(`feat:price:${SAMPLE_UUID}#123bad`)).toBe(false);
        expect(isFeatureRef(`feat:action:${SAMPLE_UUID}`, "price")).toBe(false);
        expect(isFeatureRef(19.99, "price")).toBe(false);
        expect(isFeatureRef(null)).toBe(false);
    });

    test("formats canonical refs and validates Zod schemas", () => {
        const ref = formatFeatureRef("action", SAMPLE_UUID.toUpperCase());
        expect(ref).toBe(`feat:action:${SAMPLE_UUID}`);

        const namedRef = formatFeatureRef("price", SAMPLE_UUID, "preview");
        expect(namedRef).toBe(`feat:price:${SAMPLE_UUID}#preview`);

        expect(featureRefSchema("price").safeParse(namedRef).success).toBe(true);
        expect(featureRefSchema("price").safeParse(ref).success).toBe(false);

        const priceUnion = resolvableSchema(z.number().min(0), "price");
        expect(priceUnion.safeParse(9.99).success).toBe(true);
        expect(priceUnion.safeParse(`feat:price:${SAMPLE_UUID}`).success).toBe(true);
        expect(priceUnion.safeParse(`feat:action:${SAMPLE_UUID}`).success).toBe(false);
        expect(priceUnion.safeParse(-5).success).toBe(false);
    });

    test("Item.price round-trip serializes both numeric values and feat:price:<uuid>", () => {
        expect(serializeItemPrice(12.5)).toBe("12.5");
        expect(deserializeItemPrice("12.5")).toBe(12.5);
        expect(deserializeItemPrice(12.5)).toBe(12.5);

        const priceRef = formatFeatureRef("price", SAMPLE_UUID);
        expect(serializeItemPrice(priceRef)).toBe(priceRef);
        expect(deserializeItemPrice(priceRef)).toBe(priceRef);
        expect(itemPriceSchema.safeParse(priceRef).success).toBe(true);
        expect(itemPriceSchema.safeParse(4.99).success).toBe(true);
    });
});
