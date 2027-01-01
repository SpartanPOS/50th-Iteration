import { z } from "zod";
import { Controller, Get, Post, Put } from "../decorator.ts";
import { BaseController } from "./primitives/base.controller.ts";
import { getRequestAuth } from "../auth/middleware.ts";
import { log } from "../logger.ts";
import { featureInstanceStore } from "../features/index.ts";
import {
    ModuleError,
    moduleManager,
    type ModuleSource,
} from "../modules/index.ts";

const installModuleSchema = z.object({
    enabled: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
});

const uninstallModuleSchema = z.object({
    force: z.boolean().optional(),
    deleteInstances: z.boolean().optional(),
});

const toggleEnabledSchema = z.object({
    enabled: z.boolean(),
});

const updateSettingsSchema = z.object({
    settings: z.record(z.string(), z.unknown()),
});

function handleModuleError(error: unknown, fallbackMessage: string): Response {
    if (error instanceof ModuleError) {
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

function parseSourceFilter(req: Request): ModuleSource | undefined | null {
    const raw = new URL(req.url).searchParams.get("source");
    if (!raw) return undefined;
    if (raw === "builtin" || raw === "spartan_module") return raw;
    return null;
}

function parseInstalledFilter(req: Request): boolean | undefined | null {
    const raw = new URL(req.url).searchParams.get("installed");
    if (raw === null || raw === "") return undefined;
    if (raw === "true") return true;
    if (raw === "false") return false;
    return null;
}

/**
 * ModulesController exposes backend module discovery, install/uninstall, enable/disable,
 * and schema-validated settings management.
 *
 * Security: Mounted exclusively on the isolated Admin Server (127.0.0.1:3001 by default),
 * never on the public POS API port, and protected by `modules:*` RBAC permissions.
 */
@Controller("/modules")
export class ModulesController extends BaseController {
    constructor() {
        super({ topic: "modules" });
    }

    @Get("/", "modules:read")
    async listModules(req: Request): Promise<Response> {
        const source = parseSourceFilter(req);
        if (source === null) {
            return Response.json({ error: "Invalid source filter" }, { status: 400 });
        }
        const installed = parseInstalledFilter(req);
        if (installed === null) {
            return Response.json({ error: "Invalid installed filter" }, { status: 400 });
        }

        try {
            const allModules = await moduleManager.listModules();
            const filtered = allModules.filter((m) => {
                if (source && m.source !== source) return false;
                if (installed !== undefined && m.installed !== installed) return false;
                return true;
            });

            const stats = {
                total: allModules.length,
                installed: allModules.filter((m) => m.installed).length,
                enabled: allModules.filter((m) => m.installed && m.enabled).length,
                available: allModules.filter((m) => !m.installed && !m.loadError).length,
                errors: allModules.filter((m) => Boolean(m.loadError)).length,
            };

            return Response.json({ success: true, data: filtered, stats }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error listing backend modules");
        }
    }

    @Get("/:id", "modules:read")
    async getModule(_req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing module id" }, { status: 400 });
        }

        try {
            const mod = await moduleManager.getModule(decodeURIComponent(id));
            const featureIds = new Set(mod.features.map((f) => f.id.toLowerCase()));
            const allInstances = await featureInstanceStore.list();
            const instances = allInstances.filter((inst) =>
                featureIds.has(inst.featureId.toLowerCase())
            );

            return Response.json(
                {
                    success: true,
                    data: mod,
                    instances,
                },
                { status: 200 }
            );
        } catch (error) {
            return handleModuleError(error, "Error loading module details");
        }
    }

    @Post("/rescan", "modules:install")
    async rescanModules(req: Request): Promise<Response> {
        try {
            const auth = getRequestAuth(req);
            const modules = await moduleManager.rescan();

            await this.kafka([
                {
                    key: "module.rescan",
                    value: JSON.stringify({
                        count: modules.length,
                        touchedBy: auth?.user.id ?? "system",
                    }),
                },
            ]);

            return Response.json({ success: true, data: modules }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error rescanning backend modules");
        }
    }

    @Post("/:id/install", "modules:install")
    async installModule(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing module id" }, { status: 400 });
        }

        try {
            const rawBody = await req.json().catch(() => ({}));
            const parsed = installModuleSchema.safeParse(rawBody ?? {});
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid module install payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const auth = getRequestAuth(req);
            const mod = await moduleManager.installModule(
                decodeURIComponent(id),
                parsed.data,
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "module.install",
                    value: JSON.stringify({
                        moduleId: mod.id,
                        enabled: mod.enabled,
                        touchedBy: auth?.user.id ?? "system",
                    }),
                },
            ]);

            return Response.json({ success: true, data: mod }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error installing backend module");
        }
    }

    @Post("/:id/uninstall", "modules:uninstall")
    async uninstallModule(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing module id" }, { status: 400 });
        }

        try {
            const rawBody = await req.json().catch(() => ({}));
            const parsed = uninstallModuleSchema.safeParse(rawBody ?? {});
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid module uninstall payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const auth = getRequestAuth(req);
            const mod = await moduleManager.uninstallModule(
                decodeURIComponent(id),
                parsed.data,
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "module.uninstall",
                    value: JSON.stringify({
                        moduleId: mod.id,
                        force: Boolean(parsed.data.force),
                        deleteInstances: Boolean(parsed.data.deleteInstances),
                        touchedBy: auth?.user.id ?? "system",
                    }),
                },
            ]);

            return Response.json({ success: true, data: mod }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error uninstalling backend module");
        }
    }

    @Put("/:id/enabled", "modules:configure")
    async setModuleEnabled(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing module id" }, { status: 400 });
        }

        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = toggleEnabledSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid enabled payload (expected boolean 'enabled')", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const auth = getRequestAuth(req);
            const mod = await moduleManager.setModuleEnabled(
                decodeURIComponent(id),
                parsed.data.enabled,
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "module.toggle",
                    value: JSON.stringify({
                        moduleId: mod.id,
                        enabled: mod.enabled,
                        touchedBy: auth?.user.id ?? "system",
                    }),
                },
            ]);

            return Response.json({ success: true, data: mod }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error toggling backend module");
        }
    }

    @Put("/:id/settings", "modules:configure")
    async updateModuleSettings(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing module id" }, { status: 400 });
        }

        try {
            const rawBody = await req.json().catch(() => null);
            const parsed = updateSettingsSchema.safeParse(rawBody);
            if (!parsed.success) {
                return Response.json(
                    { error: "Invalid module settings payload", details: parsed.error.issues },
                    { status: 400 }
                );
            }

            const auth = getRequestAuth(req);
            const mod = await moduleManager.updateModuleSettings(
                decodeURIComponent(id),
                parsed.data.settings,
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "module.settings.update",
                    value: JSON.stringify({
                        moduleId: mod.id,
                        touchedBy: auth?.user.id ?? "system",
                    }),
                },
            ]);

            return Response.json({ success: true, data: mod }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error updating module settings");
        }
    }

    @Post("/:id/settings/reset", "modules:configure")
    async resetModuleSettings(req: Request, params?: Record<string, string>): Promise<Response> {
        const id = params?.id;
        if (!id) {
            return Response.json({ error: "Missing module id" }, { status: 400 });
        }

        try {
            const auth = getRequestAuth(req);
            const mod = await moduleManager.resetModuleSettings(
                decodeURIComponent(id),
                auth?.user.id ?? "system"
            );

            await this.kafka([
                {
                    key: "module.settings.reset",
                    value: JSON.stringify({
                        moduleId: mod.id,
                        touchedBy: auth?.user.id ?? "system",
                    }),
                },
            ]);

            return Response.json({ success: true, data: mod }, { status: 200 });
        } catch (error) {
            return handleModuleError(error, "Error resetting module settings");
        }
    }
}
