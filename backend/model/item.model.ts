import { Category } from "./category.model";
import { Schema, Repository } from "redis-om";
import redis from "../redis";
import { BaseModel, baseSchema } from "./primitives/base.model";
import * as z from "zod";
import {
    isFeatureRef,
    resolvableSchema,
    type FeatureRef,
    type Resolvable,
} from "../features/contracts.ts";

export type ItemPrice = Resolvable<number, "price">;

export function serializeItemPrice(price: ItemPrice | undefined): string {
    if (typeof price === "string" && isFeatureRef(price, "price")) {
        return price;
    }
    const numeric = typeof price === "number" ? price : Number(price ?? 0);
    return Number.isFinite(numeric) ? String(numeric) : "0";
}

export function deserializeItemPrice(raw: unknown): ItemPrice {
    if (typeof raw === "string" && isFeatureRef(raw, "price")) {
        return raw;
    }
    if (typeof raw === "number" && Number.isFinite(raw)) {
        return raw;
    }
    const parsed = Number(raw ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
}

export const itemPriceSchema = resolvableSchema(
    z.number().min(0, { message: "Price must be a non-negative number" }),
    "price"
);

export const ItemDBSchema = baseSchema.extend({
    category: z.union([z.string(), z.instanceof(Category)]),
    name: z.string()
        .min(1, { message: "Name cannot be empty" })
        .max(100, { message: "Name cannot exceed 100 characters" }),
    price: itemPriceSchema,
    description: z.string().optional(),
    sku: z.string().default("MISC-" + Math.floor(Math.random() * 10000).toString()),
});

export type IItem = z.infer<typeof ItemDBSchema>;

const itemSchema = new Schema("Item", {
    id: { type: "string", indexed: true },
    name: { type: "string" },
    category: { type: "string" },
    description: { type: "string" },
    price: { type: "string" },
    sku: { type: "string" },
    createdAt: { type: "date" },
    updatedAt: { type: "date" },
    lastTouched: { type: "date" },
    touchedBy: { type: "string" },
    entityId: { type: "string" }
});

export const itemRepository = new Repository(itemSchema, redis as any);
if (process.env.NODE_ENV !== "test" && process.env.BUN_ENV !== "test") {
    await itemRepository.createIndex();
}

export class Item extends BaseModel<Item> {
    name!: string;
    category!: Category;
    sku!: string;
    description!: string;
    price!: ItemPrice;

    constructor(data?: Partial<Item>) {
        super(data, itemRepository);
        if (data) {
            Object.assign(this, data);
        }
    }

    fromEntity(entity: any): Item | null {
        if (!entity) return null;

        const item = new Item({
            id: entity.id,
            name: entity.name,
            category: entity.category,
            sku: entity.sku,
            description: entity.description,
            price: deserializeItemPrice(entity.price),
            createdAt: entity.createdAt,
            updatedAt: entity.updatedAt,
            lastTouched: entity.lastTouched,
            touchedBy: entity.touchedBy,
            entityId: entity.entityId
        });
        return item;
    }

    toEntityData(): Record<string, any> {
        return {
            id: this.id,
            name: this.name,
            category: this.category,
            description: this.description,
            price: serializeItemPrice(this.price),
            sku: this.sku,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt,
            lastTouched: this.lastTouched,
        };
    }

    async save(): Promise<this> {
        const data = this.toEntityData();

        if (this.entityId) {
            await itemRepository.save(this.entityId, data);
        } else {
            const savedEntity = await itemRepository.save(data);
            this.entityId = savedEntity.entityId;
        }

        return this;
    }

    async delete(): Promise<void> {
        let entityId = this.entityId;

        if (!entityId) {
            const entity = await itemRepository
                .search()
                .where("id")
                .equals(this.id)
                .return.first();
            entityId = entity?.entityId;
        }

        if (entityId) {
            await itemRepository.remove(entityId);
            this.entityId = undefined;
        }
    }
}

export type { FeatureRef };
