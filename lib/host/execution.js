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
import { normalizeTaskModel, normalizeTaskSubagent, TASK_SUBAGENT_LABELS, TASK_SUBAGENT_TOOLS } from "../shared/task-v3.js";
import { transitionTask } from "../shared/task-domain.js";
import { readUnifiedSettings } from "../shared/settings.js";
import { gateBlock } from "../shared/gates.js";
import { compareTaskLaneOrder, readTaskSort } from "../shared/task-order.js";
import { readExecutionGroups, workFingerprint } from "./execution-group.js";
import { eligibleForGroup } from "./group-selection.js";
import { markInterruption, progressCandidate, progressPolicy, progressSlotAvailable, hasPendingRetry } from "./progress.js";
import { TaskCenterError } from "./task-center.js";
import { assertTaskVersion } from "./ledger-store.js";
import { DEFAULT_RETRY_POLICY, applyRetryDecision, classifyError, planRetry, readRetryBudgets } from "./retry-policy.js";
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
    return normalizeTaskModel(task.model) ?? parseModelSetting(settingsModel);
}
/** DSH subagents are one-shot native delegates: the parent session must invoke the matching delegation tool. */
function subagentDelegationInstruction(task) {
    const subagent = normalizeTaskSubagent(task.subagent);
    if (subagent === undefined)
        return undefined;
    const label = TASK_SUBAGENT_LABELS[subagent];
    const tool = TASK_SUBAGENT_TOOLS[subagent];
    return `子智能体要求：本任务必须通过 ${tool} 工具委派给 ${label} 子智能体执行。子智能体看不到当前会话上下文，调用时请提供完整、自包含的任务目标、约束、验收标准和必要上下文；不要跳过子智能体自行完成主体工作。收到子智能体结果后，核对结果并提交执行报告；若 ${tool} 不可用或子智能体失败，请如实报告失败，不要改为自行执行。`;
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
    const subagent = subagentDelegationInstruction(task);
    if (subagent !== undefined)
        lines.push(subagent);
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
    #disposed = false;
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
    owns(executionId) { return this.#active.has(executionId); }
    wakeQueue() { void this.#pump(); }
    dispose() {
        this.#disposed = true;
        for (const cancel of this.#pendingRetryTimers.values())
            cancel();
        this.#pendingRetryTimers.clear();
        for (const timer of this.#leaseHeartbeats.values())
            clearInterval(timer);
        this.#leaseHeartbeats.clear();
    }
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
            const policy = progressPolicy(draft, task.workspaceId);
            if (this.#disposed || (options.progress && (!policy || !progressCandidate(draft, task)))) {
                throw new TaskCenterError("conflict", "自动执行已暂停或任务状态已变化", 409);
            }
            if (options.autoRetry && task.waitingForHuman)
                throw new TaskCenterError("conflict", "任务正在等待人工", 409);
            // Promote and enqueue in the same write so a refused start never moves the card.
            if (options.promoteBacklog) {
                if (task.status !== "backlog")
                    throw new TaskCenterError("conflict", "任务已不在待规划，请刷新后重试", 409);
                transitionTask(task, "todo", "user", now);
            }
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
            const last = task.executions.at(-1);
            let retryFrom = options.retryFrom;
            const resumeFrom = options.resumeFrom;
            // A manual (re)start of a task that already owns a DSH session continues
            // that conversation instead of silently opening a duplicate one.
            if (options.reusePreviousSession && retryFrom === undefined && resumeFrom === undefined && last !== undefined
                && ["failed", "interrupted", "canceled", "succeeded"].includes(String(last.outcome))
                && (typeof last.sessionId === "string" && last.sessionId.length > 0 || typeof last.resumeSessionId === "string" && last.resumeSessionId.length > 0)) {
                retryFrom = String(last.id);
            }
            const sourceId = retryFrom ?? resumeFrom;
            if (sourceId !== undefined && last?.id !== sourceId)
                throw new TaskCenterError("conflict", "只能重试或续跑最近一次执行", 409);
            // Retry and resume share the execution session, never the planning conversation.
            const previous = sourceId === undefined ? undefined : last;
            // A different subagent changed the delegation goal itself: open a fresh
            // session instead of resuming a goal that instructs another provider.
            const sameSubagent = previous === undefined
                || (normalizeTaskSubagent(previous.subagent) ?? null) === (normalizeTaskSubagent(task.subagent) ?? null);
            const sessionId = sameSubagent ? previous?.sessionId ?? previous?.resumeSessionId : undefined;
            const retryGoalId = sameSubagent ? previous?.goalId ?? previous?.retryGoalId : undefined;
            const groupId = options.autoRetry ? last?.groupId : options.groupId;
            if (options.autoRetry && groupId) {
                const group = readExecutionGroups(draft).find((row) => row.id === groupId);
                if (!group || group.paused || group.cancelledAt !== undefined || group.finishedAt !== undefined) {
                    throw new TaskCenterError("conflict", "执行组已暂停或结束，已停止自动重试", 409);
                }
            }
            if (task.claimedBy && task.claimedBy !== sessionId)
                throw new TaskCenterError("conflict", "请先释放其他会话的认领", 409);
            const progress = options.progress || (options.autoRetry && last?.progress === true)
                || (policy && !groupId && !options.scheduled && task.execution?.mode !== "scheduled");
            if (progress && task.waitingForHuman && !options.autoRetry && !options.progress) {
                // An explicit run releases the current hold. Any new hold while queued still wins.
                task.waitingForHuman = false;
                delete task.waitingReason;
            }
            if (progress && task.status === "todo" && !task.lockedFields.includes("status")) {
                transitionTask(task, "in_progress", "user", now);
            }
            if (last)
                delete last.nextRetryAt;
            const attempt = task.executions.length + 1;
            const continuationRound = resumeFrom === undefined ? 0 : Number(previous?.continuationRound ?? 0) + 1;
            const executionId = `e_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
            task.executions.push({
                id: executionId, outcome: "queued", attempt, continuationRound,
                ...(progress ? { progress: true } : {}),
                ...(options.autoRetry ? { recoveryCount: Number(last?.recoveryCount ?? 0) + (options.progress ? 1 : 0) } : {}),
                ...(groupId ? { groupId } : {}),
                ...(options.scheduled ? { scheduled: true } : {}),
                queuedAt: now, createdAt: now,
                ...(retryFrom !== undefined ? {
                    retryFrom, automaticRetry: !!options.autoRetry,
                    ...(typeof retryGoalId === "string" && { retryGoalId }),
                } : {}),
                ...(typeof sessionId === "string" && sessionId ? { sessionId, resumeSessionId: sessionId } : {}),
                model: task.model ?? null, presetId: task.presetId ?? null, permission: task.permission ?? null,
                subagent: normalizeTaskSubagent(task.subagent) ?? null,
            });
            task.updatedAt = now;
            if (options.sortBy && draft.settings?.progressSort !== options.sortBy) {
                draft.settings = { ...draft.settings, progressSort: options.sortBy };
            }
            return executionId;
        });
        if (!this.owns(outcome.result) && !this.#queue.some((item) => item.executionId === outcome.result)) {
            const item = { executionId: outcome.result, taskId };
            if (options.autoRetry || options.retryFrom !== undefined || options.resumeFrom !== undefined)
                this.#queue.unshift(item);
            else
                this.#queue.push(item);
        }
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
    /** Keep queued work in each serial workspace aligned with the currently selected board lane order. */
    #orderQueueForSerialLanes(snapshot, byId) {
        const sortBy = readTaskSort(snapshot);
        const positions = new Map();
        this.#queue.forEach((item, index) => {
            const task = byId.get(item.taskId);
            if (!task || progressPolicy(snapshot, task.workspaceId) !== "serial")
                return;
            const list = positions.get(task.workspaceId) ?? [];
            list.push(index);
            positions.set(task.workspaceId, list);
        });
        for (const indexes of positions.values()) {
            if (indexes.length < 2)
                continue;
            const ordered = indexes.map((index) => this.#queue[index]).sort((left, right) => {
                const a = byId.get(left.taskId), b = byId.get(right.taskId);
                return a && b ? compareTaskLaneOrder(a, b, sortBy) : 0;
            });
            indexes.forEach((index, position) => { this.#queue[index] = ordered[position]; });
        }
    }
    async #pump() {
        if (this.#pumping || this.#disposed || !this.#queue.length) {
            this.#notifyIdle();
            return;
        }
        this.#pumping = true;
        try {
            const snapshot = this.service.snapshot();
            const byId = new Map(snapshot.tasks.map((task) => [task.id, task]));
            this.#orderQueueForSerialLanes(snapshot, byId);
            const queuedLocally = new Set(this.#queue.map((item) => item.executionId));
            const occupied = snapshot.tasks.filter((task) => {
                const last = task.executions.at(-1);
                return (task.status === "in_progress" && !task.trashedAt && !!task.claimedBy)
                    || (hasPendingRetry(task) && !(last?.outcome === "queued" && queuedLocally.has(String(last.id))))
                    || task.executions.some((run) => run.outcome === "running" || this.owns(String(run.id)) || (run.outcome === "queued" && !!run.lease));
            });
            const foreign = occupied.filter((task) => task.executions.some((run) => run.outcome === "running" && !this.owns(String(run.id)))).length;
            // A busy workspace must not block the queue for unrelated workspaces.
            for (let i = 0; i < this.#queue.length && this.#active.size + foreign < this.#concurrencyLimit();) {
                const item = this.#queue[i];
                const task = byId.get(item.taskId);
                const record = task?.executions.find((execution) => execution.id === item.executionId);
                if (!task || record?.outcome !== "queued" || this.owns(item.executionId)) {
                    this.#queue.splice(i, 1);
                    continue;
                }
                const policy = progressPolicy(snapshot, task.workspaceId);
                if ((record.progress && (!policy || task.blocked || task.waitingForHuman
                    || !gateBlock(snapshot.tasks, task, "manual", snapshot.settings).allowed))
                    || (policy && !progressSlotAvailable(snapshot, task, occupied.filter((row) => row !== task)))) {
                    i++;
                    continue;
                }
                this.#queue.splice(i, 1);
                occupied.push(task);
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
                if (!acquired) {
                    // Another host won the lease. Its queued record is not ours to fail.
                    this.#active.delete(executionId);
                    void this.#pump();
                    return;
                }
                this.#startLeaseHeartbeat(executionId);
            }
            let prompt = buildExecutionPrompt(task);
            const isContinuation = Number(record.continuationRound) > 0 || typeof record.resumeSessionId === "string";
            // A retry must actually re-run the task, even if its checklist is already checked.
            if (record.retryFrom) {
                prompt = `重试上次执行。请先核对已有改动，避免重复操作。\n${prompt}`;
            }
            else if (isContinuation) {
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
                const instruction = subagentDelegationInstruction(task);
                if (instruction !== undefined)
                    prompt = `${prompt}\n\n${instruction}`;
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
            let recorded = false;
            const recordSession = async (session) => {
                const now = this.#now();
                await this.service.store.mutate("execution.running", (draft) => {
                    const target = draft.tasks.find((row) => row.id === taskId);
                    const execution = target?.executions.at(-1);
                    const group = record.groupId && readExecutionGroups(draft).find((row) => row.id === record.groupId);
                    if (this.#disposed || !this.owns(executionId) || !target || !execution || execution.id !== executionId
                        || execution.outcome !== "queued" || target.blocked || target.trashedAt !== undefined
                        || (record.progress && (target.waitingForHuman || !progressPolicy(draft, target.workspaceId)))
                        || (record.groupId && (!group || group.paused || group.finishedAt !== undefined || group.cancelledAt !== undefined))
                        || !gateBlock(draft.tasks, target, record.scheduled ? "scheduled" : target.status === "in_review" ? "review" : "manual", draft.settings).allowed) {
                        throw new Error("执行已取消、暂停或任务状态已改变");
                    }
                    execution.outcome = "running";
                    if (execution.resumeSessionId !== session.sessionId)
                        delete execution.retryGoalId;
                    execution.sessionId = session.sessionId;
                    if (session.model)
                        execution.model = session.model;
                    if (session.fromSeq !== undefined)
                        execution.fromSeq = session.fromSeq;
                    execution.startedAt = now;
                    execution.lastActivityAt = now;
                    if (worktreeInfo !== undefined)
                        execution.worktree = worktreeInfo;
                    if ((target.status === "todo" || target.status === "in_review") && !target.lockedFields.includes("status")) {
                        transitionTask(target, "in_progress", "agent", now);
                    }
                    target.waitingForHuman = false;
                    delete target.waitingReason;
                    target.claimedBy = session.sessionId;
                    target.claimedAt = now;
                    target.updatedAt = now;
                });
                recorded = true;
                if (!this.owns(executionId) || this.#disposed)
                    throw new Error("执行已停止");
            };
            let handle;
            try {
                const current = this.service.snapshot();
                if (!this.#active.has(executionId) || this.#disposed || (record.progress && !progressPolicy(current, task.workspaceId))) {
                    this.#active.delete(executionId);
                    if (!this.#disposed && current.tasks.some((row) => row.id === taskId && row.executions.at(-1)?.outcome === "queued")) {
                        this.#queue.unshift({ executionId, taskId });
                    }
                    await this.#releaseLease(executionId);
                    void this.#pump();
                    return;
                }
                if (record.groupId) {
                    const group = readExecutionGroups(this.service.snapshot()).find((row) => row.id === record.groupId);
                    if (!group || group.cancelledAt !== undefined || group.finishedAt !== undefined || group.paused) {
                        throw new Error("执行组已暂停或结束，未启动会话。请核对后手动重试。");
                    }
                }
                if ((record.groupId || record.progress || progressPolicy(current, task.workspaceId)) && task.isolation === "worktree" && !isolatedRoot) {
                    throw new Error(`${record.groupId ? "执行组" : "自动执行"}无法准备隔离目录：${worktreeInfo?.degraded ?? "worktree unavailable"}`);
                }
                const settings = readUnifiedSettings(this.service.snapshot());
                const resolvedModel = resolveExecutionModel(task, settings.model);
                const dispatchTask = {
                    ...task,
                    ...(isolatedRoot ? { workspacePath: isolatedRoot } : {}),
                    model: resolvedModel,
                    ...(task.permission === undefined ? { permission: settings.defaultPermission } : {}),
                };
                handle = await this.backend.start({
                    task: structuredClone(dispatchTask), executionId, attempt: Number(record.attempt) || 1,
                    continuationRound: Number(record.continuationRound) || 0,
                    ...(typeof record.resumeSessionId === "string" ? { resumeSessionId: record.resumeSessionId } : {}),
                    ...(record.retryFrom && typeof record.resumeSessionId === "string" ? { retry: { automatic: record.automaticRetry === true, goalId: record.retryGoalId } } : {}),
                    prompt, beforeSubmit: recordSession,
                });
            }
            catch (error) {
                await this.#finishStartupError(executionId, taskId, error, recorded);
                return;
            }
            // Backends that don't expose a pre-submit hook return their session at start.
            void handle.completion.catch(() => { });
            if (!recorded)
                await recordSession(handle).catch(async (error) => {
                    try {
                        await handle.cancel?.();
                    }
                    catch { /* preserve the write failure */ }
                    throw error;
                });
            const active = this.#active.get(executionId);
            if (!active) {
                await handle.cancel?.();
                await this.#releaseLease(executionId);
                this.#active.delete(executionId);
                void this.#pump();
                return;
            }
            this.#watch(executionId, taskId, handle);
        }
        catch (error) {
            await this.#finishStartupError(executionId, taskId, error);
        }
    }
    #watch(executionId, taskId, handle) {
        this.#active.set(executionId, { taskId, handle });
        void handle.completion.catch((error) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
            .then((completion) => this.#settle(executionId, taskId, completion, handle.goalId))
            .catch((error) => console.error("[dsh-kanban-master] settlement failed", executionId, error));
    }
    adopt(executionId, taskId, sessionId, fromSeq, taskTitle) {
        if (this.#disposed || this.owns(executionId))
            return;
        const handle = this.backend.adopt?.(sessionId, fromSeq, taskTitle);
        if (!handle)
            return;
        this.#startLeaseHeartbeat(executionId);
        this.#watch(executionId, taskId, handle);
    }
    async #finishStartupError(executionId, taskId, error, recorded = false) {
        const result = await this.service.store.mutate("execution.failed", (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            const execution = task?.executions.find((candidate) => candidate?.id === executionId);
            if (task === undefined || execution === undefined || execution.outcome !== (recorded ? "running" : "queued"))
                return;
            if (!recorded && execution.progress && (this.#disposed || !progressPolicy(draft, task.workspaceId)
                || task.waitingForHuman || task.blocked)) {
                return "deferred";
            }
            if (recorded && task.claimedBy === execution.sessionId) {
                delete task.claimedBy;
                delete task.claimedAt;
            }
            execution.outcome = "failed";
            execution.endedAt = this.#now();
            execution.errorMessage = error instanceof Error ? error.message : String(error);
            task.waitingForHuman = true;
            execution.errorCategory = classifyError(execution.errorMessage);
            task.waitingReason = `执行未启动：${execution.errorMessage}`.slice(0, 500);
            task.updatedAt = this.#now();
        }).catch((failure) => console.error("[dsh-kanban-master] cannot record startup failure", executionId, failure));
        await this.#releaseLease(executionId);
        this.#active.delete(executionId);
        if (result?.result === "deferred" && !this.#disposed)
            this.#queue.unshift({ executionId, taskId });
        void this.#pump();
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
    async #settle(executionId, taskId, completion, goalId) {
        let scheduled;
        const worktreeEvidence = completion.ok ? await this.#collectWorktreeEvidence(taskId) : undefined;
        try {
            await this.service.store.mutate("execution.settled", (draft) => {
                const task = draft.tasks.find((candidate) => candidate.id === taskId);
                const execution = task?.executions.find((candidate) => candidate?.id === executionId);
                if (task === undefined || execution === undefined || execution.outcome !== "running")
                    return;
                if (goalId)
                    execution.goalId = goalId;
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
                else if (/^(agent disposed|no turn\/end event recorded|host restarted|host shut down|worker lost)/i.test(execution.errorMessage)) {
                    execution.outcome = "interrupted";
                    execution.errorCategory = "host-interrupted";
                    markInterruption(draft, task);
                }
                else if (this.#retryPolicy === undefined || task.waitingForHuman) {
                    task.waitingForHuman = true;
                    task.waitingReason ||= `Execution failed: ${execution.errorMessage}`.slice(0, 500);
                }
                else {
                    const decision = planRetry(task, completion.error ?? "execution failed", { policy: this.#retryPolicy, now: this.#now() });
                    applyRetryDecision(task, decision, this.#now(), completion.error);
                    if (decision.action === "retry_transient" || decision.action === "continue") {
                        const delayMs = Math.max(0, (decision.nextRetryAt ?? this.#now()) - this.#now());
                        execution.nextRetryAt = decision.nextRetryAt ?? this.#now();
                        const action = decision.action === "continue" ? "resume" : "retry";
                        execution.retryAction = action;
                        scheduled = { action, delayMs };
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
        if (this.#disposed || this.#pendingRetryTimers.has(executionId))
            return;
        const fire = () => {
            this.#pendingRetryTimers.delete(executionId);
            if (this.#disposed)
                return;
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
    /**
     * Re-plan failed auto-progress runs that have no scheduled retry. This
     * recovers failures classified as unknown by an older classifier after a
     * restart, and re-arms tasks whose human hold was explicitly cleared.
     */
    async recoverRetryableFailures(options = {}) {
        const retryPolicy = this.#retryPolicy;
        if (this.#disposed || retryPolicy === undefined)
            return 0;
        await this.service.ready();
        const scope = options.taskIds === undefined ? undefined : new Set(options.taskIds);
        const immediate = options.immediate !== false;
        const now = this.#now();
        const isRecoverable = (ledger, task) => {
            if (scope !== undefined && !scope.has(task.id))
                return false;
            if (task.trashedAt !== undefined || task.status !== "in_progress" || task.blocked || task.claimedBy)
                return false;
            if (task.lockedFields.includes("status"))
                return false;
            if (!progressPolicy(ledger, task.workspaceId))
                return false;
            const last = task.executions.at(-1);
            if (!last || last.progress !== true || last.outcome !== "failed" || typeof last.nextRetryAt === "number")
                return false;
            if (task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))
                return false;
            if (last.groupId) {
                const group = readExecutionGroups(ledger).find((row) => row.id === last.groupId);
                if (!group || group.paused || group.cancelledAt !== undefined || group.finishedAt !== undefined)
                    return false;
            }
            if (task.waitingForHuman) {
                const lastEntry = [...(task.history ?? [])].reverse()
                    .find((entry) => entry && Number(entry.at ?? 0) >= Number(last.endedAt ?? 0));
                if (!lastEntry || lastEntry.kind !== "retry_exhausted" || lastEntry.by !== "system")
                    return false;
            }
            return true;
        };
        const snapshot = this.service.snapshot();
        if (!snapshot.tasks.some((task) => isRecoverable(snapshot, task)))
            return 0;
        const scheduled = [];
        await this.service.store.mutate("execution.retry_recover", (draft) => {
            for (const task of draft.tasks) {
                if (!isRecoverable(draft, task))
                    continue;
                const last = task.executions.at(-1);
                const errorText = String(last.errorMessage ?? last.lastError ?? "");
                const planned = planRetry(task, errorText, { policy: retryPolicy, now });
                let baseDecision;
                if (planned.action === "retry_transient" || planned.action === "continue") {
                    baseDecision = planned;
                }
                else if (planned.category === "user_cancel" && last.progress === true) {
                    // A failed progress run reported as session-cancelled is not an explicit board Stop.
                    // Requeue it within the same bounded budget so the serial lane cannot stall forever.
                    if (readRetryBudgets(task).transientRetries >= retryPolicy.maxTransientRetries)
                        continue;
                    baseDecision = { category: planned.category, action: "retry_transient", delayMs: 0, nextRetryAt: now };
                }
                else {
                    continue;
                }
                const decision = immediate ? { ...baseDecision, delayMs: 0, nextRetryAt: now } : baseDecision;
                applyRetryDecision(task, decision, now, errorText);
                last.nextRetryAt = decision.nextRetryAt ?? now;
                last.retryAction = decision.action === "continue" ? "resume" : "retry";
                task.updatedAt = now;
                scheduled.push({
                    executionId: String(last.id), action: last.retryAction,
                    delayMs: Math.max(0, Number(last.nextRetryAt) - now),
                });
            }
            return scheduled.length;
        });
        for (const item of scheduled)
            this.#scheduleAutoContinuation(item.executionId, item.action, item.delayMs);
        return scheduled.length;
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
            if (typeof active?.handle?.goalId === "string" && active.handle.goalId.length > 0)
                execution.goalId = active.handle.goalId;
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
    /** Retry in the previous execution session with a distinct attempt record. */
    async retry(executionId, options = {}) {
        const snapshot = this.service.snapshot();
        const task = snapshot.tasks.find((candidate) => candidate.executions?.some((execution) => execution?.id === executionId));
        const previous = task?.executions.find((execution) => execution?.id === executionId);
        if (task === undefined || previous === undefined)
            throw new TaskCenterError("not-found", "execution not found", 404);
        if (!["failed", "interrupted", "canceled"].includes(String(previous.outcome))) {
            throw new TaskCenterError("conflict", "only failed, interrupted or canceled executions can be retried", 409);
        }
        return this.startTask(task.id, { retryFrom: executionId, sortBy: options.sortBy });
    }
    /** Continue from a previous execution session (same session when possible). */
    async resume(executionId, options = {}) {
        const snapshot = this.service.snapshot();
        const task = snapshot.tasks.find((candidate) => candidate.executions?.some((execution) => execution?.id === executionId));
        if (task === undefined)
            throw new TaskCenterError("not-found", "execution not found", 404);
        return this.startTask(task.id, { resumeFrom: executionId, sortBy: options.sortBy });
    }
    /**
     * Startup reconciliation: adopt live sessions (best effort), mark orphaned
     * running runs interrupted, restore queued runs. No run stays 'running'
     * forever merely because the host restarted.
     */
    async reconcile(options = {}) {
        await this.service.ready();
        const report = await this.supervisor?.reconcile(options);
        let adopted = report?.adopted.length ?? 0, interrupted = report?.interrupted.length ?? 0;
        const resumeIds = [];
        for (const task of this.supervisor ? [] : this.service.snapshot().tasks) {
            for (const execution of task.executions) {
                if (execution.outcome === "running" && !this.owns(execution.id)) {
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
                        markInterruption(draft, target);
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
        const queued = this.service.snapshot().tasks.flatMap((task) => task.executions
            .filter((run) => run.outcome === "queued")
            .map((run) => ({ taskId: task.id, run }))).sort((a, b) => Number(a.run.queuedAt) - Number(b.run.queuedAt));
        for (const { taskId, run } of queued) {
            const executionId = String(run.id);
            const lease = run.lease;
            if (lease && this.supervisor && lease.ownerInstance !== this.supervisor.ownerInstance && lease.expiresAt > this.#now())
                continue;
            if (!this.owns(executionId) && !this.#queue.some((item) => item.executionId === executionId))
                this.#queue.push({ executionId, taskId });
        }
        void this.#pump();
        return { adopted, interrupted, queued: queued.length };
    }
}
//# sourceMappingURL=execution.js.map