import { z } from "zod";
import { randomUUID } from "crypto";
import { Controller, Post } from "../decorator.ts";
import { log } from "../logger.ts";

import { BaseController } from "./primitives/base.controller.ts";
import { User } from "../model/users.model.ts";
import { hashPassword, validatePasswordStrength } from "../auth/password.ts";
import { rbacService, RbacError } from "../auth/rbac.service.ts";
import { getRequestAuth } from "../auth/middleware.ts";

import { Menu } from "../model/menu.model.ts";
import { Category } from "../model/category.model.ts";
import { Item, itemPriceSchema, type ItemPrice } from "../model/item.model.ts";
import { items } from "../model/items.model.ts";
import { FeatureError, isFeatureRef, resolveFeatureTarget } from "../features/index.ts";

const addUserSchema = z.object({
    username: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9._-]+$/, "Invalid username format"),
    email: z.string().trim().email().optional().or(z.literal("")),
    password: z.string().min(8).max(128),
    roles: z.array(z.string().min(1)).min(1).optional(),
    directPermissions: z.array(z.string()).optional(),
    deniedPermissions: z.array(z.string()).optional(),
});

/**
 * AdminController handles administrative mutations for items, categories, menus, users, and devices.
 * Every route is protected by fine-grained namespace RBAC permissions.
 */
@Controller("/admin")
export class AdminController extends BaseController {

    constructor() {
        super({ topic: "config" });
    }

    @Post("/items/add", "items:write")
    async addItems(req: Request): Promise<Response> {
        const item = await req.json() as { name: string, description?: string, price?: ItemPrice, category: Category, sku?: string };
        try {
            const { name, description, price, category, sku } = item;
            const resolvedPriceInput: ItemPrice = price ?? 0;
            const parsedPrice = itemPriceSchema.safeParse(resolvedPriceInput);
            if (!parsedPrice.success) {
                return Response.json(
                    { error: "Invalid item price", details: parsedPrice.error.issues },
                    { status: 400 }
                );
            }

            if (isFeatureRef(parsedPrice.data, "price")) {
                await resolveFeatureTarget(parsedPrice.data, "price");
            }

            const newSku = sku ?? "MISC-" + Math.floor(Math.random() * 1000);

            const solvedItem = {
                name: name,
                description: description ?? '',
                price: parsedPrice.data,
                category: category,
                sku: newSku
            };

            await this.kafka([{
                key: "item:add",
                value: JSON.stringify({
                    name: solvedItem.name,
                    description: solvedItem.description,
                    price: solvedItem.price,
                    categoryId: solvedItem.category?.id,
                    sku: solvedItem.sku
                })
            }]);

            const newItem: Item = new Item({
                sku: solvedItem.sku,
                name: solvedItem.name,
                description: solvedItem.description,
                price: solvedItem.price,
                category: solvedItem.category,
            });
            await newItem.save();

            return Response.json({ success: true, data: newItem }, { status: 201 });
        } catch (error) {
            if (error instanceof FeatureError) {
                return Response.json(
                    { error: error.message, code: error.code, ...(error.details ? { details: error.details } : {}) },
                    { status: error.statusCode }
                );
            }
            log.error('Error adding item: ' + error);
            return Response.json({ error: "Internal Server Error" }, { status: 500 });
        }
    }

    @Post("/menu/add", "menu:write")
    async addMenu(req: Request): Promise<Response> {
        const menu = await req.json() as { name: string, items?: Item[], categories?: Category[], datesActive?: { startDate: string, endDate: string }[] };

        if (!menu) return Response.json({ success: false, message: "No menu provided" }, { status: 400 });
        const newMenus: Menu[] = [];
        try {
            const existingItems: Item[] = [];
            for (const item of menu.items ?? []) {
                const existingItem = await items.getByName(item.name);
                if (existingItem) {
                    existingItems.push(existingItem);
                } else {
                    return Response.json({ error: `Item not found: ${item.name}` }, { status: 400 });
                }
            }

            const existingCategories: Category[] = [];
            for (const category of menu.categories ?? []) {
                const existingCategory = await Category.getByName(category.name);
                if (existingCategory) {
                    existingCategories.push(existingCategory);
                } else {
                    return Response.json({ error: `Category not found: ${category.name}` }, { status: 400 });
                }
            }

            const auth = getRequestAuth(req);
            const now = new Date();
            const newMenu = new Menu({
                name: menu.name,
                items: existingItems,
                categories: existingCategories,
                datesActive: (menu.datesActive ?? []).map((d) => ({
                    startDate: new Date(d.startDate),
                    endDate: new Date(d.endDate),
                })),
                createdAt: now,
                updatedAt: now,
                lastTouched: now,
                touchedBy: auth?.user.id ?? "system",
            });

            await this.kafka([{
                key: "menu:add",
                value: JSON.stringify({
                    id: newMenu.id,
                    name: newMenu.name,
                    items: newMenu.items.map(i => i.id),
                    categories: newMenu.categories.map(c => c.id)
                })
            }]);
            await newMenu.save();
            newMenus.push(newMenu);

            return Response.json({ success: true, data: newMenus }, { status: 201 });
        } catch (error) {
            log.error('Error adding new menu: ' + error);
            return Response.json({ error: "Internal Server Error" }, { status: 500 });
        }
    }

    @Post("/category/add", "categories:write")
    async addCategory(req: Request): Promise<Response> {
        const categories = await req.json() as { name: string, id?: string };
        try {
            if (!categories || !categories.name) {
                return Response.json({ success: false, message: "No category name provided" }, { status: 400 });
            }

            const auth = getRequestAuth(req);
            const newCategory = new Category({
                id: categories.id ?? randomUUID(),
                name: categories.name,
                createdAt: new Date(),
                updatedAt: new Date(),
                lastTouched: new Date(),
                touchedBy: auth?.user.id ?? "system",
            });

            await this.kafka([{
                key: "category:add",
                value: JSON.stringify({
                    id: newCategory.id,
                    name: newCategory.name,
                    createdAt: newCategory.createdAt.toISOString(),
                    updatedAt: newCategory.updatedAt.toISOString(),
                    lastTouched: newCategory.lastTouched.toISOString(),
                    touchedBy: newCategory.touchedBy ? newCategory.touchedBy : "null"
                })
            }]);

            await newCategory.save();

            return Response.json({ success: true, data: newCategory }, { status: 201 });
        } catch (error) {
            log.error('Error adding category: ' + error);
            return Response.json({ error: "Internal Server Error" }, { status: 500 });
        }
    }

    /**
     * Creates a new user with strong scrypt password hashing, validated RBAC roles (defaulting to least-privilege "cashier"),
     * privilege escalation checks, and safe public output (never exposing passwordHash in response or Kafka events).
     */
    @Post("/user/add", "users:write")
    async addUser(req: Request): Promise<Response> {
        try {
            const auth = getRequestAuth(req);
            const rawBody = await req.json().catch(() => null);
            const parsed = addUserSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid user creation payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const { username, email, password, roles, directPermissions, deniedPermissions } = parsed.data;

            const passwordCheck = validatePasswordStrength(password);
            if (!passwordCheck.valid) {
                return Response.json(
                    { error: "Password does not meet security requirements", details: passwordCheck.errors },
                    { status: 400 }
                );
            }

            const existing = await User.getByUsername(username);
            if (existing) {
                return Response.json({ error: `Username '${username}' already exists` }, { status: 409 });
            }

            // Default to least-privilege "cashier" role if none provided
            const targetRoles = roles ?? ["cashier"];
            const validatedRoles = await rbacService.validateUserRoleAssignment(
                targetRoles,
                auth?.effectivePermissions
            );

            const validatedPerms = await rbacService.validateUserDirectPermissions(
                directPermissions ?? [],
                deniedPermissions ?? [],
                auth?.effectivePermissions
            );

            const passwordHash = await hashPassword(password);

            const newUser = new User({
                username,
                email: email ?? "",
                passwordHash,
                roles: validatedRoles,
                directPermissions: validatedPerms.directPermissions,
                deniedPermissions: validatedPerms.deniedPermissions,
                isActive: true,
                touchedBy: auth?.user.id ?? "system",
            });
            await newUser.save();

            const safeUser = newUser.toPublicJSON();

            await this.kafka([{
                key: "user:add",
                value: JSON.stringify({
                    id: safeUser.id,
                    username: safeUser.username,
                    roles: safeUser.roles,
                    createdAt: safeUser.createdAt,
                    touchedBy: safeUser.touchedBy,
                })
            }]);

            return Response.json({ success: true, data: safeUser }, { status: 201 });
        } catch (error) {
            if (error instanceof RbacError) {
                return Response.json(
                    { error: error.message, ...(error.details ? { details: error.details } : {}) },
                    { status: error.statusCode }
                );
            }
            log.error('Error creating user: ' + error);
            return Response.json({ error: "Internal Server Error" }, { status: 500 });
        }
    }

    @Post("/device/add", "devices:manage")
    async addDevice(req: Request): Promise<Response> {
        const { deviceId, deviceName } = await req.json() as { deviceId: string, deviceName: string };
        try {
            if (!deviceId || !deviceName) {
                return Response.json({ error: "Missing deviceId or deviceName" }, { status: 400 });
            }
            log.info(`Adding device: ${deviceId} - ${deviceName}`);
            await this.kafka([{
                key: "device:add",
                value: JSON.stringify({ deviceId, deviceName })
            }]);
            return Response.json({ success: true, message: `Device ${deviceName} added successfully.` }, { status: 201 });
        } catch (error) {
            log.error('Error adding device: ' + error);
            return Response.json({ error: "Internal Server Error" }, { status: 500 });
        }
    }
}
