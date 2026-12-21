/**
 * INT-301 Execution Engine (M3 step 1).
 *
 * A small, testable orchestrator: start a task run (FIFO queue + global
 * concurrency cap), persist the execution record, stop/retry/resume, and
 * reconcile orphaned runs after a host restart. The actual DSH agent/session
 * backend is injected (`ExecutionBackend`), so the engine stays independent
 * of the host model API and can be tested deterministically.
 */
import { randomUUID } from "node:crypto";
import { transitionTask } from "../shared/task-domain.js";
import { readUnifiedSettings } from "../shared/settings.js";
import { gateBlock } from "../shared/gates.js";
import { readExecutionGroups, workFingerprint } from "./execution-group.js";
import { eligibleForGroup } from "./group-selection.js";
import { TaskCenterError } from "./task-center.js";
import { assertTaskVersion } from "./ledger-store.js";
import { DEFAULT_RETRY_POLICY, applyRetryDecision, planRetry } from "./retry-policy.js";
import { planResume } from "./checkpoint.js";
import { applyPeriodicCompletion } from "./scheduler.js";
/** Parse the unified settings model string ("provider/model") into a task model reference. */
export function parseModelSetting(value) {
    if (typeof value !== "string")
        return undefined;
    const text = value.trim();
    const slash = text.indexOf("/");
    if (slash <= 0 || slash >= text.length - 1)
        return undefined;
    const provider = text.slice(0, slash).trim();
    const model = text.slice(slash + 1).trim();
    return provider.length > 0 && model.length > 0 ? { provider, model } : undefined;
}
/** A task-pinned model wins; otherwise fall back to the unified settings model. */
export function resolveExecutionModel(task, settingsModel) {
    const pinned = task.model;
    if (pinned !== undefined && pinned !== null && typeof pinned.provider === "string" && typeof pinned.model === "string")
        return pinned;
    return parseModelSetting(settingsModel);
}
/** The prompt seen by an execution includes the last human rejection reason. */
export function buildExecutionPrompt(task) {
    const base = task.prompt || task.description || task.title;
    const review = task.review;
    const rejection = review?.lastRejectionReason;
    const lines = [base, `\n看板任务 ${task.id} · ${task.title}`];
    if (task.prompt && task.description && task.prompt !== task.description)
        lines.push(`任务描述：${task.description}`);
    if (task.acceptanceCriteria)
        lines.push(`验收标准：${task.acceptanceCriteria}`);
    for (const item of task.checklist ?? [])
        lines.push(`- [${item.checked ? "x" : " "}] ${item.text}`);
    if (typeof rejection === "string" && rejection.trim())
        lines.push(`上次验收退回原因：${rejection}`);
    lines.push("用 kanban_get 核对任务和评论，完成后用 kanban_execution_report 交接改动、自验与风险，留给用户验收。");
    return lines.join("\n");
}
export class ExecutionEngine {
    service;
    backend;
    maxConcurrent;
    #now;
    #queue = [];
    #active = new Map();
    #idleWaiters = [];
    #retryPolicy;
    #scheduleTimer;
    #pendingRetryTimers = new Map();
    #leaseHeartbeats = new Map();
    #workspacePathForTask;
    #gitIsolation;
    /** Optional INT-311 lease supervisor; when attached, dispatch acquires a lease and renews it. */
    supervisor;
    #pumping = false;
    constructor(options) {
        this.service = options.service;
        this.backend = options.backend;
        this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 1);
        this.#now = options.now ?? (() => Date.now());
        this.#retryPolicy = options.retryPolicy === undefined ? undefined : { ...DEFAULT_RETRY_POLICY, ...options.retryPolicy };
        this.#workspacePathForTask = options.workspacePathForTask;
        this.#gitIsolation = options.gitIsolation;
        this.#scheduleTimer = options.scheduleTimer ?? ((callback, delayMs) => {
            const timer = setTimeout(callback, delayMs);
            timer.unref?.();
            return () => clearTimeout(timer);
        });
    }
    get activeCount() { return this.#active.size; }
    get queuedCount() { return this.#queue.length; }
    get busy() { return this.#active.size > 0 || this.#queue.length > 0 || this.#pumping; }
    waitForIdle() {
        if (!this.busy)
            return Promise.resolve();
        return new Promise((resolve) => this.#idleWaiters.push(resolve));
    }
    #notifyIdle() {
        if (this.busy)
            return;
        for (const resolve of this.#idleWaiters.splice(0))
            resolve();
    }
    /** Enqueue/start one execution record. Refuses when a run is already active for the task. */
    async startTask(taskId, options = {}) {
        await this.service.ready();
        const now = this.#now();
        const outcome = await this.service.store.mutate("execution.start", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                throw new TaskCenterError("not-found", `task ${taskId} not found`, 404);
            if (options.ifVersion !== undefined)
                assertTaskVersion(task, options.ifVersion);
            if (task.trashedAt !== undefined || task.blocked || !["todo", "in_progress", "in_review"].includes(task.status)) {
                throw new TaskCenterError("conflict", "请先恢复任务、解除阻塞并移至待办", 409);
            }
            if (options.scheduled && (task.status !== "todo" || task.execution?.dispatchingRunAt === undefined)) {
                throw new TaskCenterError("conflict", "定时任务已变更", 409);
            }
            if (options.groupId !== undefined) {
                const group = readExecutionGroups(draft).find((row) => row.id === options.groupId);
                if (!group || group.startedAt === undefined || group.finishedAt !== undefined || group.paused || group.cancelledAt !== undefined
                    || group.workspaceId !== task.workspaceId || !group.taskIds.includes(taskId) || !eligibleForGroup(task)
                    || (group.confirmedWork && group.confirmedWork[taskId] !== workFingerprint(task))) {
                    throw new TaskCenterError("conflict", "执行组已暂停或任务不可执行", 409);
                }
            }
            const gate = gateBlock(draft.tasks, task, options.scheduled ? "scheduled" : task.status === "in_review" ? "review" : "manual", draft.settings);
            if (!gate.allowed)
                throw new TaskCenterError(gate.code ?? "conflict", gate.reason ?? "task is blocked by a dependency gate", 409);
            if (task.executions.some((execution) => execution?.outcome === "queued" || execution?.outcome === "running")) {
                throw new TaskCenterError("conflict", "a task can only have one queued or running execution", 409);
            }
            const previous = options.resumeFrom === undefined ? undefined
                : task.executions.find((execution) => execution?.id === options.resumeFrom);
            if (options.resumeFrom !== undefined && previous === undefined)
                throw new TaskCenterError("not-found", "resume execution not found", 404);
            const last = task.executions.at(-1);
            const sourceId = options.retryFrom ?? options.resumeFrom;
            if (sourceId !== undefined && last?.id !== sourceId)
                throw new TaskCenterError("conflict", "只能重试或续跑最近一次执行", 409);
            const groupId = options.autoRetry ? last?.groupId : options.groupId;
            if (options.autoRetry && groupId) {
                const group = readExecutionGroups(draft).find((row) => row.id === groupId);
                if (!group || group.paused || group.cancelledAt !== undefined || group.finishedAt !== undefined) {
                    throw new TaskCenterError("conflict", "执行组已暂停或结束，已停止自动重试", 409);
                }
            }
            if (task.claimedBy && task.claimedBy !== previous?.sessionId)
                throw new TaskCenterError("conflict", "请先释放其他会话的认领", 409);
            if (last)
                delete last.nextRetryAt;
            const attempt = task.executions.length + 1;
            const continuationRound = Number(previous?.continuationRound ?? 0) + (options.resumeFrom === undefined ? 0 : 1);
            const executionId = `e_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
            task.executions.push({
                id: executionId, outcome: "queued", attempt, continuationRound,
                ...(groupId ? { groupId } : {}),
                ...(options.scheduled ? { scheduled: true } : {}),
                queuedAt: now, createdAt: now,
                sessionId: previous?.sessionId, resumeSessionId: previous?.sessionId,
                model: task.model ?? null, presetId: task.presetId ?? null, permission: task.permission ?? null,
            });
            task.updatedAt = now;
            return executionId;
        });
        this.#queue.push({ executionId: outcome.result, taskId });
        void this.#pump();
        return { executionId: outcome.result, state: "queued" };
    }
    /** Effective concurrency: an explicit unified settings.maxConcurrent wins over the constructor option. */
    #concurrencyLimit() {
        try {
            const raw = this.service.snapshot()?.settings?.unified;
            if (raw !== undefined && raw !== null && Number.isInteger(raw.maxConcurrent)
                && raw.maxConcurrent >= 1 && raw.maxConcurrent <= 16)
                return raw.maxConcurrent;
        }
        catch { /* ledger not loaded yet */ }
        return this.maxConcurrent;
    }
    #startLeaseHeartbeat(executionId) {
        if (this.supervisor === undefined)
            return;
        const interval = Math.max(1000, Math.floor(this.supervisor.leaseMs / 3));
        const timer = setInterval(() => { void this.supervisor?.heartbeat(executionId).catch(() => { }); }, interval);
        timer.unref?.();
        this.#leaseHeartbeats.set(executionId, timer);
    }
    async #releaseLease(executionId) {
        const timer = this.#leaseHeartbeats.get(executionId);
        if (timer !== undefined)
            clearInterval(timer);
        this.#leaseHeartbeats.delete(executionId);
        try {
            await this.supervisor?.release(executionId);
        }
        catch { /* lease owner might have changed */ }
    }
    async #pump() {
        if (this.#pumping)
            return;
        this.#pumping = true;
        try {
            while (this.#active.size < this.#concurrencyLimit() && this.#queue.length > 0) {
                const item = this.#queue.shift();
                const snapshot = this.service.snapshot();
                const task = snapshot.tasks?.find((candidate) => candidate.id === item.taskId);
                const record = task?.executions?.find((execution) => execution?.id === item.executionId);
                if (task === undefined || record === undefined || record.outcome !== "queued")
                    continue;
                this.#active.set(item.executionId, { taskId: item.taskId });
                void this.#dispatch(item.executionId, item.taskId);
            }
        }
        finally {
            this.#pumping = false;
            this.#notifyIdle();
        }
    }
    async #dispatch(executionId, taskId) {
        try {
            const snapshot = this.service.snapshot();
            const task = snapshot.tasks.find((candidate) => candidate.id === taskId);
            const record = task?.executions.find((execution) => execution?.id === executionId);
            if (task === undefined || record === undefined) {
                this.#active.delete(executionId);
                return;
            }
            const gate = gateBlock(snapshot.tasks, task, record.scheduled ? "scheduled" : task.status === "in_review" ? "review" : "manual", snapshot.settings);
            if (!gate.allowed || task.trashedAt !== undefined || task.blocked || !["todo", "in_progress", "in_review"].includes(task.status)
                || (task.claimedBy && task.claimedBy !== record.resumeSessionId)) {
                throw new Error(gate.reason ?? "任务已不可执行");
            }
            if (this.supervisor !== undefined) {
                const acquired = await this.supervisor.acquire(executionId);
                if (!acquired)
                    throw new Error("execution lease is held by another instance");
                this.#startLeaseHeartbeat(executionId);
            }
            let prompt = buildExecutionPrompt(task);
            const isContinuation = Number(record.continuationRound) > 0 || typeof record.resumeSessionId === "string";
            if (isContinuation) {
                const plan = planResume(task, { id: executionId, sessionId: record.resumeSessionId ?? record.sessionId }, {
                    sessionAvailable: true, runId: executionId, attempt: Number(record.attempt) || 1,
                });
                if (plan.strategy === "no-work") {
                    await this.service.store.mutate("execution.no_work", (draft) => {
                        const target = draft.tasks.find((candidate) => candidate.id === taskId);
                        const execution = target?.executions.find((candidate) => candidate?.id === executionId);
                        if (target === undefined || execution === undefined || execution.outcome !== "queued")
                            return;
                        execution.checkpoint = plan.checkpoint;
                        execution.outcome = "succeeded";
                        execution.endedAt = this.#now();
                        execution.noWork = true;
                        if (target.status === "todo" && !target.lockedFields.includes("status"))
                            transitionTask(target, "in_progress", "agent", this.#now());
                        if (target.status === "in_progress" && !target.lockedFields.includes("status"))
                            transitionTask(target, "in_review", "agent", this.#now());
                        delete target.claimedBy;
                        delete target.claimedAt;
                        target.updatedAt = this.#now();
                    });
                    await this.#releaseLease(executionId);
                    this.#active.delete(executionId);
                    void this.#pump();
                    return;
                }
                prompt = plan.prompt;
                await this.service.store.mutate("execution.checkpoint", (draft) => {
                    const execution = draft.tasks.flatMap((candidate) => candidate.executions ?? []).find((row) => row?.id === executionId);
                    if (execution !== undefined)
                        execution.checkpoint = plan.checkpoint;
                });
            }
            let worktreeInfo;
            let isolatedRoot;
            if (this.#gitIsolation !== undefined && task.isolation === "worktree") {
                const workspacePath = this.#workspacePath(task);
                if (workspacePath === undefined) {
                    worktreeInfo = { degraded: "workspace path is unavailable" };
                }
                else {
                    try {
                        const hasPreparedWorktree = typeof task.branch === "string" && task.branch.length > 0
                            && Array.isArray(task.repos) && (task.repos?.length ?? 0) > 0;
                        const prepared = await this.#gitIsolation.prepare(task, { workspacePath, reuse: isContinuation || hasPreparedWorktree });
                        if (prepared.note !== undefined && prepared.fields !== undefined) {
                            isolatedRoot = prepared.root;
                            prompt = `${prompt}\n\n${prepared.note}`;
                            worktreeInfo = { ...prepared.fields };
                            await this.service.store.mutate("execution.worktree_prepare", (draft) => {
                                const target = draft.tasks.find((candidate) => candidate.id === taskId);
                                if (target === undefined)
                                    return;
                                target.branch = prepared.fields.branch;
                                target.branches = prepared.fields.branches;
                                target.repos = prepared.fields.repos;
                                target.updatedAt = this.#now();
                            });
                        }
                        else if (prepared.degraded !== undefined) {
                            worktreeInfo = { degraded: prepared.degraded };
                        }
                    }
                    catch (error) {
                        worktreeInfo = { degraded: error instanceof Error ? error.message.slice(0, 300) : String(error) };
                    }
                }
            }
            let handle;
            try {
                if (!this.#active.has(executionId)) {
                    await this.#releaseLease(executionId);
                    return;
                }
                if (record.groupId) {
                    const group = readExecutionGroups(this.service.snapshot()).find((row) => row.id === record.groupId);
                    if (!group || group.cancelledAt !== undefined || group.finishedAt !== undefined || group.paused) {
                        throw new Error("执行组已暂停或结束，未启动会话。请核对后手动重试。");
                    }
                }
                if (record.groupId && task.isolation === "worktree" && !isolatedRoot) {
                    throw new Error(`执行组无法准备隔离目录：${worktreeInfo?.degraded ?? "worktree unavailable"}`);
                }
                const settings = readUnifiedSettings(this.service.snapshot());
                const resolvedModel = resolveExecutionModel(task, settings.model);
                const dispatchTask = {
                    ...task,
                    ...(isolatedRoot ? { workspacePath: isolatedRoot } : {}),
                    ...(resolvedModel !== undefined ? { model: resolvedModel } : {}),
                    ...(task.permission === undefined ? { permission: settings.defaultPermission } : {}),
                };
                handle = await this.backend.start({
                    task: structuredClone(dispatchTask), executionId, attempt: Number(record.attempt) || 1,
                    continuationRound: Number(record.continuationRound) || 0,
                    ...(typeof record.resumeSessionId === "string" ? { resumeSessionId: record.resumeSessionId } : {}),
                    prompt,
                });
            }
            catch (error) {
                await this.#markFailedBeforeSession(executionId, taskId, error);
                await this.#releaseLease(executionId);
                this.#active.delete(executionId);
                void this.#pump();
                return;
            }
            // The session may already be producing output while the running record is persisted.
            void handle.completion.catch(() => { });
            const now = this.#now();
            const running = await this.service.store.mutate("execution.running", (draft) => {
                const target = draft.tasks.find((candidate) => candidate.id === taskId);
                const execution = target?.executions.find((candidate) => candidate?.id === executionId);
                if (target === undefined || execution === undefined || execution.outcome !== "queued")
                    return;
                execution.outcome = "running";
                execution.sessionId = handle.sessionId;
                execution.startedAt = now;
                execution.lastActivityAt = now;
                if (worktreeInfo !== undefined)
                    execution.worktree = worktreeInfo;
                if ((target.status === "todo" || target.status === "in_review") && !target.lockedFields.includes("status")) {
                    transitionTask(target, "in_progress", "agent", now);
                }
                target.waitingForHuman = false;
                delete target.waitingReason;
                target.claimedBy = handle.sessionId;
                target.claimedAt = now;
                target.updatedAt = now;
                return true;
            }).catch(async (error) => {
                try {
                    await handle.cancel?.();
                }
                catch { /* preserve the write failure */ }
                throw error;
            });
            const active = this.#active.get(executionId);
            if (!active || !running.result) {
                await handle.cancel?.();
                await this.#releaseLease(executionId);
                this.#active.delete(executionId);
                void this.#pump();
                return;
            }
            active.handle = handle;
            void handle.completion.then((completion) => this.#settle(executionId, taskId, completion), (error) => {
                void this.#settle(executionId, taskId, { ok: false, error: error instanceof Error ? error.message : String(error) });
            });
        }
        catch (error) {
            await this.#markFailedBeforeSession(executionId, taskId, error).catch(() => { });
            await this.#releaseLease(executionId);
            this.#active.delete(executionId);
            void this.#pump();
        }
    }
    async #markFailedBeforeSession(executionId, taskId, error) {
        await this.service.store.mutate("execution.failed", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            const execution = task?.executions.find((candidate) => candidate?.id === executionId);
            if (task === undefined || execution === undefined || execution.outcome !== "queued")
                return;
            execution.outcome = "failed";
            execution.endedAt = this.#now();
            execution.errorMessage = error instanceof Error ? error.message : String(error);
            task.waitingForHuman = true;
            task.waitingReason = `Execution failed: ${execution.errorMessage}`.slice(0, 500);
            task.updatedAt = this.#now();
        });
    }
    #workspacePath(task) {
        try {
            const resolved = this.#workspacePathForTask?.(task);
            if (typeof resolved === "string" && resolved.length > 0)
                return resolved;
        }
        catch { /* resolver is optional */ }
        return task.workspacePath;
    }
    async #collectWorktreeEvidence(taskId) {
        if (this.#gitIsolation === undefined)
            return undefined;
        try {
            const task = this.service.snapshot().tasks?.find((candidate) => candidate.id === taskId);
            if (task === undefined || task.isolation !== "worktree")
                return undefined;
            const workspacePath = this.#workspacePath(task);
            if (workspacePath === undefined)
                return undefined;
            return await this.#gitIsolation.collect(task, { workspacePath });
        }
        catch {
            return undefined;
        }
    }
    async #settle(executionId, taskId, completion) {
        let scheduled;
        const worktreeEvidence = completion.ok ? await this.#collectWorktreeEvidence(taskId) : undefined;
        try {
            await this.service.store.mutate("execution.settled", (draft) => {
                const task = draft.tasks.find((candidate) => candidate.id === taskId);
                const execution = task?.executions.find((candidate) => candidate?.id === executionId);
                if (task === undefined || execution === undefined || execution.outcome !== "running")
                    return;
                execution.outcome = completion.ok ? "succeeded" : "failed";
                execution.endedAt = this.#now();
                if (!completion.ok)
                    execution.errorMessage = (completion.error ?? "execution failed").slice(0, 1000);
                if (worktreeEvidence !== undefined && execution.worktree !== undefined && typeof execution.worktree === "object") {
                    execution.worktree.evidence = worktreeEvidence;
                }
                if (completion.ok) {
                    if (task.status === "in_progress" && !task.lockedFields.includes("status"))
                        transitionTask(task, "in_review", "agent", this.#now());
                    applyPeriodicCompletion(draft, taskId, executionId, true, this.#now());
                }
                else if (this.#retryPolicy === undefined) {
                    task.waitingForHuman = true;
                    task.waitingReason = `Execution failed: ${execution.errorMessage}`.slice(0, 500);
                }
                else {
                    const decision = planRetry(task, completion.error ?? "execution failed", { policy: this.#retryPolicy, now: this.#now() });
                    applyRetryDecision(task, decision, this.#now(), completion.error);
                    if (decision.action === "retry_transient" || decision.action === "continue") {
                        const delayMs = Math.max(0, (decision.nextRetryAt ?? this.#now()) - this.#now());
                        execution.nextRetryAt = decision.nextRetryAt ?? this.#now();
                        execution.retryAction = decision.action === "continue" ? "resume" : "retry";
                        scheduled = { action: decision.action === "continue" ? "resume" : "retry", delayMs };
                    }
                }
                delete task.claimedBy;
                delete task.claimedAt;
                task.updatedAt = this.#now();
            });
            if (scheduled !== undefined)
                this.#scheduleAutoContinuation(executionId, scheduled.action, scheduled.delayMs);
        }
        finally {
            await this.#releaseLease(executionId);
            this.#active.delete(executionId);
            void this.#pump();
        }
    }
    /** Arm one auto retry/resume timer (deduplicated per execution). */
    #scheduleAutoContinuation(executionId, action, delayMs) {
        if (this.#pendingRetryTimers.has(executionId))
            return;
        const fire = () => {
            this.#pendingRetryTimers.delete(executionId);
            void this.service.store.mutate("execution.retry_due", (draft) => {
                const task = draft.tasks.find((candidate) => candidate.executions.at(-1)?.id === executionId);
                const execution = task?.executions.at(-1);
                if (execution === undefined || execution.outcome !== "failed" || typeof execution.nextRetryAt !== "number")
                    return false;
                delete execution.nextRetryAt;
                if (execution.groupId) {
                    const group = readExecutionGroups(draft).find((row) => row.id === execution.groupId);
                    if (!group || group.paused || group.cancelledAt !== undefined || group.finishedAt !== undefined) {
                        task.waitingForHuman = true;
                        task.waitingReason = "执行组已暂停或结束，请核对后手动重试。";
                        return false;
                    }
                }
                return task.id;
            }).then((mutation) => {
                if (!mutation.result)
                    return;
                return this.startTask(mutation.result, { autoRetry: true, ...(action === "retry" ? { retryFrom: executionId } : { resumeFrom: executionId }) });
            }).catch(() => { });
        };
        const cancel = this.#scheduleTimer(fire, Math.max(0, delayMs));
        this.#pendingRetryTimers.set(executionId, typeof cancel === "function" ? cancel : () => { });
    }
    /** Re-arm pending nextRetryAt timers after a host restart. Returns number of timers scheduled. */
    schedulePendingRetries() {
        let count = 0;
        const snapshot = this.service.snapshot();
        for (const task of snapshot.tasks)
            for (const execution of task.executions ?? []) {
                if (execution?.outcome !== "failed" || typeof execution?.nextRetryAt !== "number" || this.#pendingRetryTimers.has(execution.id))
                    continue;
                this.#scheduleAutoContinuation(execution.id, execution.retryAction === "resume" ? "resume" : "retry", Math.max(0, execution.nextRetryAt - this.#now()));
                count += 1;
            }
        return count;
    }
    /** Cancel a queued or running execution; a user stop never auto-retries. */
    async stop(executionId) {
        const index = this.#queue.findIndex((item) => item.executionId === executionId);
        let cancelled = false;
        if (index >= 0) {
            this.#queue.splice(index, 1);
            cancelled = true;
        }
        const active = this.#active.get(executionId);
        if (active !== undefined)
            cancelled = true;
        await this.service.store.mutate("execution.stopped", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.executions?.some((execution) => execution?.id === executionId));
            const execution = task?.executions.find((candidate) => candidate?.id === executionId);
            if (task === undefined || execution === undefined)
                return;
            if (execution.outcome !== "queued" && execution.outcome !== "running")
                return;
            execution.outcome = "canceled";
            execution.endedAt = this.#now();
            if (task.status === "in_progress" && !task.lockedFields.includes("status"))
                task.status = "todo";
            delete task.claimedBy;
            delete task.claimedAt;
            task.updatedAt = this.#now();
            cancelled = true;
        });
        try {
            await active?.handle?.cancel?.();
        }
        catch { /* persisted cancellation wins over late completion */ }
        await this.#releaseLease(executionId);
        this.#active.delete(executionId);
        void this.#pump();
        return cancelled;
    }
    /** Retry a failed/interrupted/canceled run as a new execution record. */
    async retry(executionId) {
        const snapshot = this.service.snapshot();
        const task = snapshot.tasks.find((candidate) => candidate.executions?.some((execution) => execution?.id === executionId));
        const previous = task?.executions.find((execution) => execution?.id === executionId);
        if (task === undefined || previous === undefined)
            throw new TaskCenterError("not-found", "execution not found", 404);
        if (!["failed", "interrupted", "canceled"].includes(String(previous.outcome))) {
            throw new TaskCenterError("conflict", "only failed, interrupted or canceled executions can be retried", 409);
        }
        return this.startTask(task.id, { retryFrom: executionId });
    }
    /** Continue from a previous execution session (same session when possible). */
    async resume(executionId) {
        const snapshot = this.service.snapshot();
        const task = snapshot.tasks.find((candidate) => candidate.executions?.some((execution) => execution?.id === executionId));
        if (task === undefined)
            throw new TaskCenterError("not-found", "execution not found", 404);
        return this.startTask(task.id, { resumeFrom: executionId });
    }
    /**
     * Startup reconciliation: adopt live sessions (best effort), mark orphaned
     * running runs interrupted, restore queued runs. No run stays 'running'
     * forever merely because the host restarted.
     */
    async reconcile(options = {}) {
        await this.service.ready();
        const snapshot = this.service.snapshot();
        let adopted = 0, interrupted = 0;
        const resumeIds = [];
        for (const task of snapshot.tasks) {
            for (const execution of task.executions) {
                if (execution.outcome === "running") {
                    const lease = execution.lease;
                    if (lease !== undefined && this.supervisor !== undefined && lease.ownerInstance !== this.supervisor.ownerInstance && Number(lease.expiresAt) > this.#now())
                        continue;
                    let alive = false;
                    try {
                        alive = typeof this.backend.isAlive === "function" ? await this.backend.isAlive(String(execution.sessionId)) : false;
                    }
                    catch {
                        alive = false;
                    }
                    if (alive) {
                        adopted += 1;
                        continue;
                    }
                    await this.service.store.mutate("execution.reconciled", (draft) => {
                        const target = draft.tasks.find((candidate) => candidate.id === task.id);
                        const row = target?.executions.find((candidate) => candidate?.id === execution.id);
                        if (target === undefined || row === undefined || row.outcome !== "running")
                            return;
                        row.outcome = "interrupted";
                        row.endedAt = this.#now();
                        row.errorMessage = "host restarted or execution session is no longer alive";
                        if (target.claimedBy === row.sessionId) {
                            delete target.claimedBy;
                            delete target.claimedAt;
                        }
                        if (!target.lockedFields.includes("waitingForHuman")) {
                            target.waitingForHuman = true;
                            target.waitingReason = "Execution was interrupted by a host restart; retry or resume it.";
                        }
                        target.updatedAt = this.#now();
                    });
                    interrupted += 1;
                    if (options.autoResume === true)
                        resumeIds.push(execution.id);
                }
            }
        }
        for (const id of resumeIds) {
            try {
                await this.resume(id);
            }
            catch { /* recorded as interrupted; user can retry */ }
        }
        const queued = this.service.snapshot().tasks.flatMap((task) => task.executions)
            .filter((execution) => execution?.outcome === "queued");
        for (const execution of queued) {
            const task = this.service.snapshot().tasks.find((candidate) => candidate.executions?.some((row) => row?.id === execution.id));
            if (task !== undefined && !this.#queue.some((item) => item.executionId === execution.id))
                this.#queue.push({ executionId: execution.id, taskId: task.id });
        }
        void this.#pump();
        return { adopted, interrupted, queued: queued.length };
    }
}
//# sourceMappingURL=execution.js.map