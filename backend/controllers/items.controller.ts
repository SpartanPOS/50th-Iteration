import { log } from '../index';
import { Controller, Get, Put, Delete } from '../decorator';
import { items } from '../model/items.model';
import { itemPriceSchema, type ItemPrice } from '../model/item.model';
import { BaseController } from './primitives/base.controller';
import { FeatureError, isFeatureRef, resolveFeatureTarget } from '../features/index.ts';

@Controller('/items')
export class ItemController extends BaseController {
    constructor() {
        super({ topic: 'items' });
    }

    @Get('/', 'items:read')
    async getAllItems(_req?: Request) {
        const data = await items.getAll();
        log.trace(`Get all items: ${data}`);
        await this.kafka([{
            key: "item:getAll",
            value: Date().toString()
        }]);
        return Response.json(data);
    }

    @Get('/:id', 'items:read')
    async getItemById(_req: Request, params?: Record<string, string>) {
        const itemId = params?.id;
        log.withMetadata({ itemId }).trace('Get item by ID');
        if (!itemId) {
            return Response.json({ error: 'Missing item id' }, { status: 400 });
        }
        const item = await items.getById(itemId);
        log.withMetadata({ itemId, item }).trace('Get item by ID result');
        await this.kafka([{
            key: "item.getById",
            value: itemId
        }]);

        return Response.json(item);
    }

    @Put('/:id', 'items:write')
    async updateItem(req: Request, params?: Record<string, string>) {
        const itemId = params?.id;
        if (!itemId) {
            return Response.json({ error: 'Missing item id' }, { status: 400 });
        }

        const existing = await items.getById(itemId);
        if (!existing) {
            return Response.json({ error: 'Item not found' }, { status: 404 });
        }

        const body = await req.json().catch(() => null) as {
            name?: string;
            price?: ItemPrice;
            description?: string;
            sku?: string;
        } | null;

        if (!body) {
            return Response.json({ error: 'Invalid request body' }, { status: 400 });
        }

        if (body.price !== undefined) {
            const parsedPrice = itemPriceSchema.safeParse(body.price);
            if (!parsedPrice.success) {
                return Response.json(
                    { error: 'Invalid item price', details: parsedPrice.error.issues },
                    { status: 400 }
                );
            }
            if (isFeatureRef(parsedPrice.data, 'price')) {
                try {
                    await resolveFeatureTarget(parsedPrice.data, 'price');
                } catch (err) {
                    if (err instanceof FeatureError) {
                        return Response.json(
                            { error: err.message, code: err.code },
                            { status: err.statusCode }
                        );
                    }
                    throw err;
                }
            }
            existing.price = parsedPrice.data;
        }

        if (typeof body.name === 'string' && body.name.trim().length > 0) {
            existing.name = body.name.trim();
        }
        if (typeof body.description === 'string') {
            existing.description = body.description;
        }
        if (typeof body.sku === 'string' && body.sku.trim().length > 0) {
            existing.sku = body.sku.trim();
        }
        existing.updatedAt = new Date();
        existing.lastTouched = new Date();

        await existing.save();
        await this.kafka([{
            key: 'item.update',
            value: JSON.stringify({ id: existing.id, name: existing.name, price: existing.price })
        }]);

        return Response.json({ success: true, data: existing }, { status: 200 });
    }

    @Delete('/:id', 'items:delete')
    async deleteItem(_req: Request, params?: Record<string, string>) {
        const itemId = params?.id;
        log.withMetadata({ itemId }).trace('Delete item by ID');
        if (!itemId) {
            return Response.json({ error: 'Missing item id' }, { status: 400 });
        }
        const deleted = await items.deleteById(itemId);
        if (!deleted) {
            return Response.json({ error: 'Item not found' }, { status: 404 });
        }
        log.withMetadata({ itemId }).trace('Item deleted');
        await this.kafka([{
            key: "item.delete",
            value: itemId
        }]);
        return Response.json({ message: 'Item deleted successfully' });
    }
}
