/**
 * INT-302 host-side scheduler: one tick per interval over scheduled tasks.
 * Pure cron parsing + next-time helpers; a stateful SchedulerService for the
 * actual tick/trigger guard; and periodic completion policies (rearm/spawn).
 */
import { randomUUID } from "node:crypto";
import { gateBlock } from "../shared/gates.js";
function parseCronField(field, min, max, out) {
    for (const part of field.split(",")) {
        const [range, stepRaw] = part.split("/");
        const step = stepRaw === undefined ? 1 : Number.parseInt(stepRaw, 10);
        if (!Number.isInteger(step) || step < 1)
            return false;
        let lo, hi;
        if (range === undefined || range === "")
            return false;
        if (range === "*") {
            lo = min;
            hi = max;
        }
        else if (range.includes("-")) {
            const [a, b] = range.split("-");
            lo = Number.parseInt(a ?? "", 10);
            hi = Number.parseInt(b ?? "", 10);
            if (!Number.isInteger(lo) || !Number.isInteger(hi))
                return false;
        }
        else {
            lo = Number.parseInt(range, 10);
            if (!Number.isInteger(lo))
                return false;
            hi = stepRaw === undefined ? lo : max;
        }
        if (lo < min || hi > max || lo > hi)
            return false;
        for (let v = lo; v <= hi; v += step)
            out.add(v);
    }
    return out.size > 0;
}
/** Parse a five-field cron (star, star-slash-step, number, range, lists); Sun=0 or 7. */
export function parseCron(expr) {
    const fields = expr.trim().split(/\s+/);
    if (fields.length !== 5)
        return null;
    const ranges = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
    const sets = [];
    for (let i = 0; i < 5; i += 1) {
        const [min, max] = ranges[i];
        const set = new Set();
        if (!parseCronField(fields[i], min, max, set))
            return null;
        sets.push(set);
    }
    const weekdays = new Set();
    for (const day of sets[4])
        weekdays.add(day === 7 ? 0 : day);
    return { minutes: sets[0], hours: sets[1], days: sets[2], months: sets[3], weekdays };
}
/** Next matching minute (local time) at or after `from`; null within four years. */
export function nextCronTime(match, from) {
    const start = new Date(from);
    start.setSeconds(0, 0);
    start.setMinutes(start.getMinutes() + 1);
    const cap = from + 4 * 366 * 24 * 60 * 60 * 1000;
    let t = start.getTime();
    while (t <= cap) {
        const d = new Date(t);
        if (match.months.has(d.getMonth() + 1) && match.days.has(d.getDate()) && match.weekdays.has(d.getDay())
            && match.hours.has(d.getHours()) && match.minutes.has(d.getMinutes()))
            return t;
        t += 60_000;
    }
    return null;
}
export function parseRunAt(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim().length > 0) {
        const n = Number(value);
        if (Number.isFinite(n))
            return n;
        const parsed = Date.parse(value);
        if (!Number.isNaN(parsed))
            return parsed;
    }
    return null;
}
function comment(task, body, now, systemKey = "sys.schedule") {
    task.comments.push({
        id: `c_${randomUUID().replaceAll("-", "").slice(0, 12)}`, body, createdAt: now,
        author: { kind: "system" }, systemKey, version: 1,
    });
}
function recordSkip(task, reason, now, detail) {
    const execution = (task.execution ??= {});
    const changed = execution.lastSkipReason !== reason;
    execution.lastSkipReason = reason;
    execution.lastSkipAt = now;
    if (detail !== undefined)
        execution.lastError = detail.slice(0, 500);
    if (changed)
        comment(task, `[system] schedule skipped (${reason})${detail ? `: ${detail.slice(0, 200)}` : ""}`, now, "sys.scheduleSkipped");
}
export class SchedulerService {
    #service;
    #dispatch;
    #now;
    #skipAfterMs;
    #tickMs;
    #timers;
    #interval;
    #catchup;
    #ticking;
    #disposed = false;
    constructor(deps) {
        this.#service = deps.service;
        this.#dispatch = deps.dispatch;
        this.#now = deps.now ?? (() => Date.now());
        this.#skipAfterMs = deps.skipAfterMs ?? 5 * 60_000;
        this.#tickMs = deps.tickMs ?? 60_000;
        this.#timers = deps.timers === undefined ? {
            setInterval: (fn, ms) => { const timer = setInterval(fn, ms); timer.unref?.(); return timer; },
            clearInterval: (handle) => clearInterval(handle),
            setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; },
            clearTimeout: (handle) => clearTimeout(handle),
        } : {
            setInterval: deps.timers.setInterval, clearInterval: deps.timers.clearInterval,
            setTimeout: deps.timers.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)),
            clearTimeout: deps.timers.clearTimeout ?? ((handle) => clearTimeout(handle)),
        };
    }
    start() {
        this.#disposed = false;
        this.#interval = this.#timers.setInterval(() => { void this.tick().catch((error) => console.error("[dsh-kanban-master] scheduler tick failed:", error)); }, this.#tickMs);
        this.#catchup = this.#timers.setTimeout?.(() => { void this.tick().catch((error) => console.error("[dsh-kanban-master] scheduler tick failed:", error)); }, 3_000);
    }
    dispose() {
        this.#disposed = true;
        try {
            if (this.#interval !== undefined)
                this.#timers.clearInterval(this.#interval);
        }
        catch { /* ignore */ }
        try {
            if (this.#catchup !== undefined)
                this.#timers.clearTimeout?.(this.#catchup);
        }
        catch { /* ignore */ }
        this.#interval = undefined;
        this.#catchup = undefined;
    }
    /** One pass; concurrent calls share the same in-flight promise. */
    tick(nowValue) {
        if (this.#ticking !== undefined)
            return this.#ticking;
        const pass = this.#tickOnce(nowValue ?? this.#now()).finally(() => { if (this.#ticking === pass)
            this.#ticking = undefined; });
        this.#ticking = pass;
        return pass;
    }
    async #tickOnce(now) {
        await this.#service.ready();
        const result = { dispatched: [], skipped: [], errors: [], queued: [] };
        const snapshot = this.#service.snapshot();
        for (const candidate of snapshot.tasks) {
            if (candidate.trashedAt !== undefined)
                continue;
            const execution = candidate.execution;
            if (execution?.mode !== "scheduled")
                continue;
            if (candidate.status === "canceled" || candidate.status === "archived")
                continue;
            if (candidate.status !== "todo")
                continue;
            if (execution.lastHandledExecutionId !== undefined && execution.periodicCompletionPending === true)
                continue;
            if (execution.dispatchingRunAt !== undefined || candidate.claimedBy ||
                candidate.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))
                continue;
            const dueAt = execution.cron !== undefined ? execution.nextRunAt : parseRunAt(execution.runAt);
            if (typeof dueAt === "number" && dueAt > now)
                continue;
            const gate = candidate.blocked ? { allowed: false, code: "blocked", reason: "任务已手动阻塞" }
                : gateBlock(snapshot.tasks, candidate, "scheduled", snapshot.settings);
            if (!gate.allowed) {
                result.skipped.push(candidate.id);
                if (execution.lastSkipReason === gate.code && execution.lastError === gate.reason?.slice(0, 500))
                    continue;
                await this.#service.store.mutate("scheduler.gate-blocked", (draft) => {
                    const task = draft.tasks.find((row) => row.id === candidate.id);
                    if (task?.version !== candidate.version || task.execution?.mode !== "scheduled")
                        return;
                    recordSkip(task, gate.code ?? "blocked", now, gate.reason);
                    task.updatedAt = now;
                });
                continue;
            }
            if (typeof execution.cron === "string") {
                const match = parseCron(execution.cron);
                if (match === null) {
                    await this.#markInvalid(candidate.id, execution.cron, now);
                    result.skipped.push(candidate.id);
                    continue;
                }
                let next = typeof execution.nextRunAt === "number" ? execution.nextRunAt : undefined;
                if (next === undefined) {
                    next = nextCronTime(match, now) ?? undefined;
                    if (next === undefined) {
                        await this.#markInvalid(candidate.id, execution.cron, now);
                        result.skipped.push(candidate.id);
                        continue;
                    }
                    await this.#setNextRunAt(candidate.id, next);
                    continue;
                }
                if (next > now)
                    continue;
                const due = next;
                if (now - due > this.#skipAfterMs) {
                    const following = nextCronTime(match, now) ?? undefined;
                    await this.#markMissed(candidate.id, due, now, following);
                    result.skipped.push(candidate.id);
                    continue;
                }
                const claimed = await this.#claimDispatch(candidate.id, due, now);
                if (!claimed)
                    continue;
                result.queued.push(candidate.id);
                const ok = await this.#runDispatch(candidate.id, now);
                if (ok)
                    result.dispatched.push(candidate.id);
                else
                    result.errors.push(candidate.id);
                await this.#finishDispatch(candidate.id, now, ok, match, due);
            }
            else if (execution.runAt !== undefined) {
                const due = parseRunAt(execution.runAt);
                if (due === null) {
                    await this.#markInvalid(candidate.id, String(execution.runAt), now);
                    result.skipped.push(candidate.id);
                    continue;
                }
                if (due > now)
                    continue;
                if (now - due > this.#skipAfterMs) {
                    await this.#consumeOneShot(candidate.id, due, now, "missed-window");
                    result.skipped.push(candidate.id);
                    continue;
                }
                const claimed = await this.#claimDispatch(candidate.id, due, now);
                if (!claimed)
                    continue;
                result.queued.push(candidate.id);
                const ok = await this.#runDispatch(candidate.id, now);
                if (ok)
                    result.dispatched.push(candidate.id);
                else
                    result.errors.push(candidate.id);
                await this.#finishOneShot(candidate.id, now, ok);
            }
        }
        return result;
    }
    async #runDispatch(taskId, now) {
        try {
            await this.#dispatch(taskId);
            return true;
        }
        catch (error) {
            await this.#service.store.mutate("scheduler.dispatch-failed", (draft) => {
                const task = draft.tasks.find((t) => t.id === taskId);
                if (task === undefined)
                    return;
                const execution = (task.execution ??= {});
                execution.lastError = error instanceof Error ? error.message : String(error);
                execution.lastSkipReason = "dispatch-failed";
                execution.lastSkipAt = now;
                task.updatedAt = now;
            });
            return false;
        }
    }
    async #claimDispatch(taskId, due, now) {
        const out = await this.#service.store.mutate("scheduler.queue", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined || task.status !== "todo" || task.trashedAt !== undefined)
                return false;
            const execution = task.execution;
            if (execution?.mode !== "scheduled" || execution.dispatchingRunAt !== undefined || task.blocked || task.claimedBy
                || (execution.cron !== undefined ? execution.nextRunAt : parseRunAt(execution.runAt)) !== due
                || !gateBlock(draft.tasks, task, "scheduled", draft.settings).allowed)
                return false;
            execution.dispatchingRunAt = due;
            execution.queuedAt = now;
            return true;
        });
        return out.result === true;
    }
    async #finishDispatch(taskId, now, ok, match, due) {
        await this.#service.store.mutate("scheduler.after-dispatch", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                return;
            const execution = (task.execution ??= {});
            delete execution.dispatchingRunAt;
            delete execution.queuedAt;
            if (ok) {
                delete execution.lastSkipReason;
                delete execution.lastSkipAt;
                delete execution.lastError;
                execution.lastRunAt = now;
                execution.lastScheduledDue = due;
                const next = nextCronTime(match, now) ?? undefined;
                if (next === undefined) {
                    execution.nextRunAt = undefined;
                    recordSkip(task, "cron-dead", now);
                }
                else
                    execution.nextRunAt = next;
            }
            task.updatedAt = now;
        });
    }
    async #finishOneShot(taskId, now, ok) {
        await this.#service.store.mutate("scheduler.after-dispatch", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                return;
            const execution = (task.execution ??= {});
            delete execution.dispatchingRunAt;
            delete execution.queuedAt;
            delete execution.runAt;
            if (ok) {
                delete execution.lastSkipReason;
                delete execution.lastSkipAt;
                delete execution.lastError;
                execution.lastRunAt = now;
            }
            execution.mode = "claim";
            task.updatedAt = now;
        });
    }
    async #consumeOneShot(taskId, due, now, reason) {
        await this.#service.store.mutate("scheduler.missed-one-shot", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                return;
            const execution = (task.execution ??= {});
            delete execution.runAt;
            execution.mode = "claim";
            execution.lastScheduledDue = due;
            recordSkip(task, reason, now);
            task.updatedAt = now;
        });
    }
    async #markMissed(taskId, due, now, following) {
        await this.#service.store.mutate("scheduler.missed", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                return;
            const execution = (task.execution ??= {});
            execution.lastScheduledDue = due;
            execution.nextRunAt = following;
            recordSkip(task, "missed-window", now);
            task.updatedAt = now;
        });
    }
    async #setNextRunAt(taskId, next) {
        await this.#service.store.mutate("scheduler.initialize-next", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                return;
            const execution = (task.execution ??= {});
            if (execution.nextRunAt === undefined)
                execution.nextRunAt = next;
        });
    }
    async #markInvalid(taskId, value, now) {
        await this.#service.store.mutate("scheduler.invalid", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                return;
            const execution = (task.execution ??= {});
            execution.nextRunAt = undefined;
            execution.lastRunAt = undefined;
            recordSkip(task, "invalid-schedule", now, value);
            task.updatedAt = now;
        });
    }
}
/**
 * Apply periodic completion policy for a successful scheduled run:
 * `rearm` returns the same card to todo for the next cron; `spawn` leaves
 * this card in review, creates a fresh successor todo card for the next cron,
 * and consumes the original schedule. Returns the successor (if any).
 */
export function applyPeriodicCompletion(ledger, taskId, executionId, ok, now) {
    if (!ok)
        return undefined;
    const task = ledger.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined)
        return undefined;
    const execution = (task.execution ?? {});
    if (execution.mode !== "scheduled" || typeof execution.cron !== "string")
        return undefined;
    if (execution.lastHandledExecutionId === executionId)
        return undefined;
    const match = parseCron(execution.cron);
    const next = match === null ? undefined : nextCronTime(match, now) ?? undefined;
    const policy = execution.periodicCompletion === "rearm" ? "rearm" : "spawn";
    if (policy === "rearm") {
        task.status = "todo";
        task.updatedAt = now;
        task.updatedBy = { kind: "system" };
        delete task.claimedBy;
        delete task.claimedAt;
        execution.nextRunAt = next;
        execution.lastHandledExecutionId = executionId;
        delete execution.dispatchingRunAt;
        delete execution.queuedAt;
        comment(task, next === undefined ? "[system] cron has no future run; schedule disabled" : "[system] periodic run done; task returned to todo for the next cron", now, "sys.periodicRearmed");
        return undefined;
    }
    // spawn: the finished card goes to human review; a fresh todo card carries the cron.
    if (next === undefined) {
        task.status = "in_review";
        execution.mode = "claim";
        execution.lastHandledExecutionId = executionId;
        comment(task, "[system] cron has no future run; schedule disabled", now, "sys.cronDead");
        task.updatedAt = now;
        return undefined;
    }
    const successor = structuredClone(task);
    successor.id = `t_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    successor.status = "todo";
    successor.version = 1;
    successor.createdAt = now;
    successor.updatedAt = now;
    successor.executions = [];
    successor.comments = [];
    successor.claimedBy = undefined;
    successor.claimedAt = undefined;
    successor.title = task.title;
    successor.execution = { mode: "scheduled", cron: execution.cron, nextRunAt: next, periodicCompletion: "spawn" };
    execution.mode = "claim";
    execution.lastHandledExecutionId = executionId;
    task.status = "in_review";
    task.updatedAt = now;
    task.updatedBy = { kind: "system" };
    delete task.claimedBy;
    delete task.claimedAt;
    comment(task, `[system] periodic run done; successor card ${successor.id} carries the next cron`, now, "sys.periodicHandoff");
    ledger.tasks.push(successor);
    return successor;
}
//# sourceMappingURL=scheduler.js.map