/** INT-311 Run leases + startup reconciliation (owner-instance lease, adopt/interrupt). */
import { randomUUID } from "node:crypto";
import { assertTaskVersion } from "./ledger-store.js";
import { markInterruption } from "./progress.js";
function locate(snapshot, executionId) {
    for (const task of snapshot.tasks ?? []) {
        const execution = task.executions?.find((row) => row?.id === executionId);
        if (execution)
            return { task, execution };
    }
    return undefined;
}
export class RunSupervisor {
    service;
    engine;
    backend;
    ownerInstance;
    leaseMs;
    #now;
    #maxAutoResumes;
    #sessionAutoResume;
    #restoringSessions;
    constructor(options) {
        this.service = options.service;
        this.engine = options.engine;
        this.backend = options.backend ?? options.engine?.backend;
        this.ownerInstance = options.ownerInstance ?? `host_${randomUUID().slice(0, 8)}`;
        this.leaseMs = options.leaseMs ?? 30_000;
        this.#now = options.now ?? (() => Date.now());
        this.#maxAutoResumes = options.maxAutoResumes ?? 3;
        this.#sessionAutoResume = options.sessionAutoResume ?? false;
        this.#restoringSessions = options.restoringSessions;
    }
    /** Acquire the execution lease atomically. With ifVersion the task version is CAS-checked too. */
    async acquire(executionId, options = {}) {
        let acquired = false;
        await this.service.store.mutate("run.lease.acquire", (draft) => {
            const found = locate(draft, executionId);
            if (found === undefined || !["queued", "running"].includes(found.execution.outcome))
                return;
            if (options.ifVersion !== undefined)
                assertTaskVersion(found.task, options.ifVersion);
            const previous = found.execution.lease;
            if (previous && previous.ownerInstance !== this.ownerInstance && previous.expiresAt > this.#now())
                return;
            const now = this.#now();
            found.execution.lease = {
                id: `lease_${randomUUID().slice(0, 12)}`, ownerInstance: this.ownerInstance,
                acquiredAt: now, heartbeatAt: now, expiresAt: now + this.leaseMs,
                generation: Number(previous?.generation ?? 0) + 1,
            };
            acquired = true;
        });
        return acquired;
    }
    /** Renew only a lease owned by this instance. */
    async heartbeat(executionId) {
        let ok = false;
        await this.service.store.mutate("run.lease.heartbeat", (draft) => {
            const found = locate(draft, executionId);
            if (found === undefined || found.execution.lease?.ownerInstance !== this.ownerInstance)
                return;
            const now = this.#now();
            found.execution.lease.heartbeatAt = now;
            found.execution.lease.expiresAt = now + this.leaseMs;
            ok = true;
        });
        return ok;
    }
    async release(executionId) {
        let ok = false;
        await this.service.store.mutate("run.lease.release", (draft) => {
            const found = locate(draft, executionId);
            if (found === undefined || found.execution.lease?.ownerInstance !== this.ownerInstance)
                return;
            delete found.execution.lease;
            ok = true;
        });
        return ok;
    }
    /** Startup/hot-reload: adopt live agents, interrupt dead runs, optionally resume within a budget. */
    async reconcile(options = {}) {
        await this.service.ready();
        const report = { adopted: [], interrupted: [], resumed: [], skipped: [] };
        const snapshot = this.service.snapshot();
        const running = [];
        for (const task of snapshot.tasks ?? [])
            for (const execution of task.executions ?? []) {
                if (execution?.outcome === "running" && !this.engine?.owns?.(execution.id))
                    running.push({ taskId: task.id, execution });
            }
        const restoring = running.length ? await this.#restoringSessions?.() : undefined;
        const foreign = (lease) => lease && lease.ownerInstance !== this.ownerInstance && lease.expiresAt > this.#now();
        for (const { taskId, execution } of running) {
            const lease = execution.lease;
            if (foreign(lease) || restoring?.has(execution.sessionId)) {
                report.skipped.push(execution.id);
                continue;
            }
            let alive = false;
            try {
                alive = this.backend?.isAlive ? await this.backend.isAlive(String(execution.sessionId)) : false;
            }
            catch {
                report.skipped.push(execution.id);
                continue;
            }
            if (alive) {
                const adopted = await this.service.store.mutate("run.adopted", (draft) => {
                    const found = locate(draft, execution.id);
                    if (found === undefined || found.execution.outcome !== "running")
                        return;
                    if (foreign(found.execution.lease) || this.engine?.owns?.(execution.id))
                        return;
                    const now = this.#now();
                    const old = found.execution.lease;
                    found.execution.lease = { id: `lease_${randomUUID().slice(0, 12)}`, ownerInstance: this.ownerInstance, acquiredAt: now, heartbeatAt: now, expiresAt: now + this.leaseMs, generation: Number(old?.generation ?? 0) + 1 };
                    found.task.history = [...(found.task.history ?? []), { kind: "run_adopted", by: this.ownerInstance, at: now, note: `adopted ${execution.id} session ${execution.sessionId ?? "?"}` }];
                    return { title: String(found.task.title) };
                });
                if (!adopted.result)
                    continue;
                this.engine?.adopt?.(execution.id, taskId, execution.sessionId, execution.fromSeq, adopted.result.title);
                report.adopted.push(execution.id);
                continue;
            }
            const interrupted = await this.service.store.mutate("run.interrupted", (draft) => {
                const found = locate(draft, execution.id);
                if (found === undefined || found.execution.outcome !== "running")
                    return;
                if (foreign(found.execution.lease) || this.engine?.owns?.(execution.id))
                    return;
                const now = this.#now();
                found.execution.outcome = "interrupted";
                found.execution.endedAt = now;
                found.execution.errorMessage = "host restarted or execution session is no longer alive";
                found.execution.errorCategory = "host-interrupted";
                delete found.execution.lease;
                if (found.task.claimedBy === found.execution.sessionId) {
                    delete found.task.claimedBy;
                    delete found.task.claimedAt;
                }
                markInterruption(draft, found.task, this.#sessionAutoResume);
                found.task.history = [...(found.task.history ?? []), { kind: "run_interrupted", by: this.ownerInstance, at: now, note: `lease expired or session dead: ${execution.id}` }];
                found.task.updatedAt = now;
                return true;
            });
            if (!interrupted.result)
                continue;
            report.interrupted.push(execution.id);
            if (options.autoResume === true && report.resumed.length < this.#maxAutoResumes && this.engine !== undefined) {
                if (this.#sessionAutoResume) {
                    await this.service.store.mutate("run.auto_resume_deferred", (draft) => {
                        const found = locate(draft, execution.id);
                        if (found === undefined)
                            return;
                        found.task.history = [...(found.task.history ?? []), { kind: "auto_resume_deferred", by: this.ownerInstance, at: this.#now(), note: "deferred to DSH session-auto-resume (single resumer)" }];
                    });
                }
                else {
                    try {
                        await this.engine.resume(execution.id);
                        report.resumed.push(execution.id);
                    }
                    catch { /* stays interrupted for manual retry */ }
                }
            }
        }
        return report;
    }
    /** Graceful host shutdown: running runs become interrupted and leases are cleared. */
    async shutdown() {
        const out = [];
        await this.service.store.mutate("run.supervisor.shutdown", (draft) => {
            for (const task of draft.tasks ?? [])
                for (const execution of task.executions ?? []) {
                    if (execution?.outcome === "running" && execution.lease?.ownerInstance === this.ownerInstance) {
                        execution.outcome = "interrupted";
                        execution.endedAt = this.#now();
                        execution.errorMessage = "host shut down gracefully";
                        execution.errorCategory = "host-shutdown";
                        if (task.claimedBy === execution.sessionId) {
                            delete task.claimedBy;
                            delete task.claimedAt;
                        }
                        markInterruption(draft, task, this.#sessionAutoResume);
                        delete execution.lease;
                        out.push(execution.id);
                        task.history = [...(task.history ?? []), { kind: "run_shutdown_interrupted", by: this.ownerInstance, at: this.#now(), note: execution.id }];
                    }
                }
        });
        return out;
    }
}
//# sourceMappingURL=run-supervisor.js.map