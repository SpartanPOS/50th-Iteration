import { AdminController } from "./config.controller.ts";
import { ItemController } from "./items.controller.ts";
import { MenuController } from "./menu.controller.ts";
import { TXController } from "./tx.controller.ts";
import { UserController } from "./users.controller.ts";
import { DeviceController } from "./device.controller.ts";
import { CategoryController } from "./category.controler.ts";
import { RbacController } from "./rbac.controller.ts";
import { FeatureController } from "./features.controller.ts";

export default [
    AdminController,
    RbacController,
    FeatureController,
    ItemController,
    MenuController,
    TXController,
    UserController,
    DeviceController,
    CategoryController,
];
