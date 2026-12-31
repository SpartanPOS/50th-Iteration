import { Controller, Get } from '../decorator';
import { Menu } from '../model/menu.model';
import { log } from '../index';
import { BaseController } from './primitives/base.controller';

import type { IItem } from '../model/item.model';
import type { ICategory } from '../model/category.model';

export interface MenuActiveDate {
    startDate: Date;
    endDate: Date;
}

export interface IMenu {
    id: string;
    name: string;
    items: IItem[];
    categories: ICategory[];
    datesActive: MenuActiveDate[];
    createdAt: Date;
    updatedAt: Date;
}    

@Controller('/menu')
export class MenuController extends BaseController{
    constructor() {
        super({ topic: 'menu' });
    }

    @Get('/', 'menu:read')
    async getAllItems(_req?: Request) {
        const data = await Menu.getAll();
        log.withMetadata({ data }).trace('Get all items');
        return Response.json(data);
    }

    @Get('/:id', 'menu:read')
    async getItemById(_req: Request, params?: Record<string, string>) {
        const menuId = params?.id;
        if (!menuId) {
            return Response.json({ error: 'Missing menu id' }, { status: 400 });
        }
        log.withMetadata({ menuId }).trace('Get menu by ID');
        const item = await Menu.getById(menuId);
        if (!item) {
            return Response.json({ error: 'Menu not found' }, { status: 404 });
        }
        return Response.json(item);
    }
}