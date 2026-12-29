import { log } from '../index';
import { Controller, Get, Delete } from '../decorator';
import { items } from '../model/items.model';
import { BaseController } from './primitives/base.controller';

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
            key: "item.getAll",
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
        const item = await items.getById(itemId)
        log.withMetadata({ itemId, item }).trace('Get item by ID result');
        await this.kafka([{
            key: "item.getById",
            value: itemId
        }]);
        
        return Response.json(item)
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