import { gateSettings } from "../shared/gates.js";
import { readUnifiedSettings } from "../shared/settings.js";
import { planGroups, readExecutionGroups } from "./execution-group.js";
import { progressCandidates } from "./progress.js";
/** The maintenance view must explain the same limits that the dispatcher applies. */
export function activeGroupPlans(ledger, engineLimit = 3) {
    const groups = readExecutionGroups(ledger).filter((group) => Number.isFinite(group.startedAt) && group.cancelledAt === undefined && group.finishedAt === undefined
        && !!group.workspaceId && (group.policy === "serial" || group.policy === "parallel"));
    if (!groups.length)
        return [];
    const configured = ledger.settings?.unified;
    const { maxConcurrent } = readUnifiedSettings(ledger);
    return planGroups({
        groups, tasks: ledger.tasks, dependencyGateOn: gateSettings(ledger.settings).gateOn,
        globalMaxConcurrency: configured?.maxConcurrent === maxConcurrent ? maxConcurrent : engineLimit,
    });
}
/** Run after engine reconciliation. Only committed ledger changes wake the runner; the engine owns retries. */
export function startGroupRunner(service, engine) {
    let disposed = false;
    let running = false;
    let dirty = false;
    async function tick() {
        engine.wakeQueue();
        const ledger = service.snapshot();
        const pending = progressCandidates(ledger);
        if (pending.length) {
            for (const task of pending) {
                if (disposed)
                    return;
                const interrupted = task.executions.at(-1);
                try {
                    await engine.startTask(task.id, {
                        ifVersion: task.version, progress: true,
                        ...(interrupted ? { autoRetry: true, resumeFrom: String(interrupted.id) } : {}),
                    });
                }
                catch (error) {
                    console.warn("[dsh-kanban-master] progress dispatch rejected:", task.id, error);
                }
            }
            // Successful enqueues wake another pass with an up-to-date count of occupied slots.
            if (dirty)
                return;
        }
        const plans = activeGroupPlans(ledger, engine.maxConcurrent);
        if (!plans.length)
            return;
        const finished = new Set(plans.filter((plan) => plan.state === "done").map((plan) => plan.groupId));
        if (finished.size) {
            // mutate always writes and notifies, even for an empty callback. Abort a stale close;
            // the intervening commit already requested a fresh plan.
            const stale = new Error("stale group plan");
            await service.store.mutate("group.finish", (draft) => {
                if (disposed || draft.revision !== ledger.revision)
                    throw stale;
                const now = Date.now();
                for (const group of readExecutionGroups(draft)) {
                    if (finished.has(group.id))
                        group.finishedAt = group.updatedAt = now;
                }
            }).catch((error) => { if (error !== stale)
                throw error; });
            return;
        }
        const byId = new Map(ledger.tasks.map((task) => [task.id, task]));
        await Promise.all(plans.flatMap((plan) => plan.dispatch.map(async (id) => {
            const task = byId.get(id);
            try {
                await engine.startTask(task.id, { ifVersion: task.version, groupId: plan.groupId });
            }
            catch (error) {
                // No speculative writes on a rejected enqueue. A changed task/group triggers a new pass.
                console.warn("[dsh-kanban-master] group dispatch rejected:", plan.groupId, id, error);
            }
        })));
    }
    // Each enqueue can emit several snapshots before resolving. Coalesce them without losing the last one.
    async function wake() {
        dirty = true;
        if (running)
            return;
        running = true;
        while (dirty && !disposed) {
            dirty = false;
            try {
                await tick();
            }
            catch (error) {
                console.error("[dsh-kanban-master] group runner failed:", error);
            }
        }
        running = false;
    }
    const unsubscribe = service.subscribe(wake);
    void wake();
    return () => { disposed = true; unsubscribe(); };
}
//# sourceMappingURL=group-runner.js.map