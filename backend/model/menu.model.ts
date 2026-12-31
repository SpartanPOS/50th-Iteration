import type { Item } from "./item.model";
import type { User } from "./users.model";
import type { Category } from "./category.model";
import { BaseModel } from "./primitives/base.model";
import { Schema, Repository } from "redis-om";
import redis from "../redis";
import * as z from "zod";

interface MenuActiveDate {
    startDate: Date;
    endDate: Date;
}

export interface IMenu {
    id: string;
    name: string;
    items: Item[];
    categories: Category[];
    datesActive: MenuActiveDate[];
    createdAt: Date;
    updatedAt: Date;
    lastTouched: Date;
    touchedBy: string | null;
}

const menuSchema = new Schema('Menu', {
    id: { type: 'string', indexed: true },
    name: { type: 'string' },
    items: { type: 'string[]' },
    categories: { type: 'string[]' },
    datesActive: { type: 'string[]' },
    createdAt: { type: 'date' },
    updatedAt: { type: 'date' },
    lastTouched: { type: 'date' },
    touchedBy: { type: 'string' },
});

const zMenuSchema = z.object({
    id: z.string(),
    name: z.string()
    .min(1, { message: "Menu name cannot be empty" })
    .max(20, { message: "Menu name cannot exceed 20 characters" }),
    items: z.array(z.string()),
    
    categories: z.array(z.string()),
    datesActive: z.array(z.object({
        startDate: z.string(),
        endDate: z.string(),
    })),
    createdAt: z.string(),
    updatedAt: z.string(),
    lastTouched: z.string(),
    touchedBy: z.string(),
});

export class Menu extends BaseModel<Menu> {
    name!: string;
    items!: Item[];
    categories!: Category[];
    datesActive!: MenuActiveDate[];

    constructor(data?: Partial<Menu>) {
        super(data, menuRepository);
        if (data) {
            Object.assign(this, data);
        }
    }

    fromEntity(entity: any): Menu | null {
        if (!entity) return null;

        let parsedUser: User | null = null;
        if (entity.touchedBy) {
            try {
                parsedUser = JSON.parse(entity.touchedBy);
            } catch {
                // Fallback if it is not stringified JSON (e.g. raw ID or string)
            }
        }

        const parsedDates: MenuActiveDate[] = Array.isArray(entity.datesActive)
            ? entity.datesActive.map((d: any) => {
                if (typeof d === 'string') {
                    try {
                        const parsed = JSON.parse(d);
                        return { startDate: new Date(parsed.startDate), endDate: new Date(parsed.endDate) };
                    } catch {
                        return d;
                    }
                }
                return d;
            })
            : [];

        const menu = new Menu({
            id: entity.id,
            name: entity.name,
            items: entity.items ?? [],
            categories: entity.categories ?? [],
            datesActive: parsedDates,
            createdAt: entity.createdAt,
            updatedAt: entity.updatedAt,
            lastTouched: entity.lastTouched,
            touchedBy: (parsedUser ?? entity.touchedBy) as any,
        });
        menu.entityId = entity.entityId;
        return menu;
    }

    toEntityData(): Record<string, any> {
        const now = new Date();
        return {
            id: String(this.id),
            name: this.name,
            items: (this.items ?? []).map((item: any) =>
                typeof item === 'string' ? item : String(item?.id ?? item)
            ),
            categories: (this.categories ?? []).map((category: any) =>
                typeof category === 'string' ? category : String(category?.id ?? category)
            ),
            datesActive: (this.datesActive ?? []).map((range: any) =>
                typeof range === 'string' ? range : JSON.stringify(range)
            ),
            createdAt: this.createdAt ?? now,
            updatedAt: this.updatedAt ?? now,
            lastTouched: this.lastTouched ?? this.updatedAt ?? now,
            touchedBy: this.touchedBy ? String(this.touchedBy) : "system",
        };
    }

    async save(): Promise<this> {
        const data = this.toEntityData();
        let savedEntity;

        if (this.entityId) {
            // Update existing
            savedEntity = await menuRepository.save(this.entityId, data);
        } else {
            // Create new
            savedEntity = await menuRepository.save(data);
            this.entityId = savedEntity.entityId;
        }

        return this;
    }

    async delete(): Promise<void> {
        if (this.entityId) {
            await menuRepository.remove(this.entityId);
            this.entityId = undefined;
        }
    }
}

export const menuRepository = new Repository(menuSchema, redis as any);
if (process.env.NODE_ENV !== "test" && process.env.BUN_ENV !== "test") {
    await menuRepository.createIndex();
}
