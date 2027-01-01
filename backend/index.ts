import { serve } from "bun";
import { log } from "./logger.ts";

import {
    onNewClient,
    onCloseClient,
    onMessage,
    startWebSocketConsumer,
    type WSClientData,
} from "./controllers/ws.controller.ts";

import "reflect-metadata";
import resourceHandler from "./controllers/index.ts";
import {
    applySecurityHeaders,
    authorizeWebSocket,
} from "./auth/middleware.ts";
import { rbacService } from "./auth/rbac.service.ts";
import { hashPassword, validatePasswordStrength } from "./auth/password.ts";
import { User } from "./model/users.model.ts";
import { buildRoutesMap, createRequestHandler } from "./router.ts";
import { moduleManager } from "./modules/index.ts";
import { startAdminServer } from "./admin-server.ts";

export { buildRoutesMap, createRequestHandler, log, startAdminServer };

/**
 * Optionally seeds a bootstrap admin account from environment variables on first startup
 * when no active admin user exists yet.
 */
async function bootstrapInitialAdmin(): Promise<void> {
    const username = process.env.BOOTSTRAP_ADMIN_USERNAME?.trim();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (!username || !password) return;

    const activeAdmins = await User.countActiveAdmins();
    log.info(`Active admins: ${activeAdmins}`);
    if (activeAdmins > 0) return;

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
        throw new Error(`BOOTSTRAP_ADMIN_PASSWORD is too weak: ${strength.errors.join("; ")}`);
    }

    const passwordHash = await hashPassword(password);
    const admin = new User({
        username,
        email: process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() ?? "",
        roles: ["admin"],
        passwordHash,
        isActive: true,
        touchedBy: "system-bootstrap",
    });
    await admin.save();
    log.info(`Bootstrapped initial admin user '${username}'`);
}

async function main() {
    log.info("Starting the server...");
    await rbacService.initialize();
    await moduleManager.initialize();
    await bootstrapInitialAdmin();
    void startWebSocketConsumer().catch((err) => {
        log.error("WebSocket Kafka consumer error: " + err);
    });

    const handleHttpRequest = createRequestHandler(resourceHandler, {
        debug: (msg) => log.debug(msg),
        error: (msg) => log.error(msg),
        info: (msg, meta) => (meta ? log.withMetadata(meta).info(msg) : log.info(msg)),
    });

    const server = serve<WSClientData>({
        port: Number(process.env.PORT || 3000),

        websocket: {
            open(ws) {
                onNewClient(ws);
                log.info(`Authenticated WebSocket opened for user '${ws.data.auth.user.username}'`);
            },
            message(ws, message) {
                onMessage(ws, message);
            },
            close(ws) {
                onCloseClient(ws);
                log.info(`WebSocket closed for user '${ws.data.auth.user.username}'`);
            },
        },

        async fetch(req, server) {
            const isUpgrade = req.headers.get("upgrade")?.toLowerCase() === "websocket";
            if (isUpgrade) {
                const wsAuth = await authorizeWebSocket(req);
                if (!wsAuth.ok) {
                    return applySecurityHeaders(wsAuth.response, {
                        isAuthResponse: true,
                        origin: req.headers.get("Origin"),
                    });
                }
                if (wsAuth.auth && server.upgrade(req, { data: { auth: wsAuth.auth } })) {
                    return;
                }
                return Response.json({ error: "WebSocket upgrade failed" }, { status: 400 });
            }

            return handleHttpRequest(req);
        },
    });
    log.info(`Server is running on ${server.hostname}:${server.port}`);

    if (process.env.ADMIN_SERVER_ENABLED !== "false") {
        startAdminServer();
    }
}

if (process.env.NODE_ENV !== "test" && process.env.BUN_ENV !== "test") {
    main().catch((error) => {
        log.error("An error occurred: " + error);
        console.error("An error occurred:", error);
        process.exit(1);
    });
}
