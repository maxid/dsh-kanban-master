import { defaultLedgerPath } from "./host/ledger-store.js";
import { LedgerStore } from "./host/ledger-store.js";
import { TaskCenterService } from "./host/task-center.js";
import { createTaskCenterRoutes } from "./host/task-center-http.js";
import { resolveDshHome } from "./host/dsh-home.js";
export const name = "dsh-kanban-master";
/**
 * Mount the host half.
 * @param ctx - Cordis host context of the mounted bundle.
 */
export function apply(ctx) {
    const dshHome = resolveDshHome();
    const store = new LedgerStore({ filePath: defaultLedgerPath(dshHome) });
    const service = new TaskCenterService({ store });
    // Stable Cordis service for other plugins: reads/subscriptions and dispatch.
    try {
        ctx.provide?.("taskCenter", service);
    }
    catch {
        ctx.logger?.warn?.("[dsh-kanban-master] taskCenter service unavailable");
    }
    ctx.effect?.(() => () => { void service.close(); }, "dsh-kanban-master: service lifetime");
    ctx.inject?.(["connection", "webServer"], (webCtx) => {
        const webServer = webCtx.webServer;
        if (webServer === undefined || typeof webServer.register !== "function")
            return;
        for (const route of createTaskCenterRoutes({ service, connection: webCtx.connection })) {
            const register = () => webServer.register({
                kind: "prefix",
                path: route.prefix,
                auth: "required",
                handler: (req, res, peer) => route.handler(req, res, peer),
            });
            try {
                if (typeof webCtx.effect === "function")
                    webCtx.effect(register, `dsh-kanban-master: ${route.prefix}`);
                else
                    register();
            }
            catch {
                ctx.logger?.warn?.(`[dsh-kanban-master] failed to register ${route.prefix}`);
            }
        }
    });
    const message = "[dsh-kanban-master] loaded (M2 task center)";
    ctx.logger?.info?.(message);
    console.info(message);
}
//# sourceMappingURL=index.js.map