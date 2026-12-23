/**
 * INT-204 Task Center service: a stable Cordis service (`taskCenter`) and the
 * command/query layer used by the HTTP adapter and (later) agent tools.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import { LedgerFormatError } from "../shared/ledger-v3.js";
import { parseCron, parseRunAt } from "./scheduler.js";
import { applySettingsPatch, readUnifiedSettings, DEFAULT_UNIFIED_SETTINGS } from "../shared/settings.js";
import { resetRetryBudget } from "./retry-policy.js";
import { blockedByDependency, gateBlock, gateSettings } from "../shared/gates.js";
import { groupCandidates } from "./group-selection.js";
import { progressPreview } from "./progress.js";
import { normalizeTaskSort, readTaskSort } from "../shared/task-order.js";
import { cancelGroup, createGroup, planGroups, readExecutionGroups, updateGroup, workFingerprint } from "./execution-group.js";
import { TASK_ISOLATIONS, TASK_ORIGINS, TASK_PERMISSIONS, TASK_PRIORITIES, TASK_STATUSES, TASK_SUBAGENTS } from "../shared/task-v3.js";
import { TaskDomainError, assertStatusTransition, claimTask, transitionTask, validateBlockedBy, } from "../shared/task-domain.js";
import { LedgerTaskNotFoundError, LedgerVersionConflictError, } from "./ledger-store.js";
import { clonePlain } from "./cow-draft.js";
export class TaskCenterError extends Error {
    code;
    status;
    constructor(code, message, status = 400) {
        super(message);
        this.name = "TaskCenterError";
        this.code = code;
        this.status = status;
    }
}
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function invalid(message) {
    throw new TaskCenterError("invalid-input", message, 400);
}
function mapPolicyKey(key, from, to) {
    return key === from ? to : key;
}
function clearDismissedWorkspace(settings, workspaceId) {
    const dismissed = Array.isArray(settings.dismissedWorkspaces)
        ? settings.dismissedWorkspaces.filter((id) => typeof id === "string")
        : [];
    const records = Array.isArray(settings.dismissedWorkspaceRecords)
        ? settings.dismissedWorkspaceRecords.filter(isRecord)
        : [];
    const wasDismissed = dismissed.includes(workspaceId) || records.some((row) => row.workspaceId === workspaceId);
    settings.dismissedWorkspaces = dismissed.filter((id) => id !== workspaceId);
    settings.dismissedWorkspaceRecords = records.filter((row) => row.workspaceId !== workspaceId);
    return wasDismissed;
}
function requireString(value, field) {
    if (typeof value !== "string" || value.trim().length === 0)
        invalid(`${field} must be a non-empty string`);
    return value;
}
function requireIfVersion(payload) {
    if (!Number.isInteger(payload.ifVersion))
        invalid("ifVersion must be an integer");
    return payload.ifVersion;
}
function wantsVersionBump(payload) {
    if (payload.bumpVersion === undefined)
        return true;
    if (typeof payload.bumpVersion !== "boolean")
        invalid("bumpVersion must be a boolean");
    return payload.bumpVersion;
}
function taskNotFound(id) {
    throw new TaskCenterError("not-found", `task ${id} not found`, 404);
}
function assertEditable(task, idle = false) {
    if (task.trashedAt !== undefined)
        invalid("请先从回收站恢复任务");
    if (idle && task.executions.some((run) => run.outcome === "queued" || run.outcome === "running")) {
        throw new TaskCenterError("conflict", "任务正在排队或执行，请先停止执行", 409);
    }
}
function validateExecutionFields(input) {
    if (input.permission !== undefined && !TASK_PERMISSIONS.includes(input.permission))
        invalid("permission must be read-only | workspace-write | danger-full-access");
    if (input.isolation !== undefined && !TASK_ISOLATIONS.includes(input.isolation))
        invalid("isolation must be none | worktree");
    if (input.subagent !== undefined && input.subagent !== null && !TASK_SUBAGENTS.includes(input.subagent))
        invalid("subagent must be codex | claude-code | null");
    if (input.presetId !== undefined && (typeof input.presetId !== "string" || input.presetId.length > 100))
        invalid("presetId must be a string of at most 100 chars");
    const model = input.model;
    if (model != null && (!isRecord(model) || typeof model.provider !== "string" || !model.provider.trim()
        || typeof model.model !== "string" || !model.model.trim()
        || (model.reasoningEffort !== undefined && typeof model.reasoningEffort !== "string"))) {
        invalid("model must be {provider, model, reasoningEffort?} with non-empty strings");
    }
    const execution = input.execution;
    if (execution === undefined)
        return;
    if (!isRecord(execution))
        invalid("execution must be an object");
    if (execution.mode !== "claim" && execution.mode !== "scheduled")
        invalid("execution.mode must be claim | scheduled");
    if (execution.mode === "scheduled") {
        if ((execution.cron === undefined) === (execution.runAt === undefined))
            invalid("定时任务必须且只能选择 cron 或一次性运行时间");
        if (execution.cron !== undefined && (typeof execution.cron !== "string" || parseCron(execution.cron) === null))
            invalid("execution.cron is not a valid five-field cron");
        if (execution.runAt !== undefined && parseRunAt(execution.runAt) === null)
            invalid("execution.runAt must be a timestamp or date string");
        if (execution.periodicCompletion !== undefined && !["spawn", "rearm"].includes(String(execution.periodicCompletion)))
            invalid("periodicCompletion must be spawn | rearm");
    }
}
export class TaskCenterService {
    store;
    #now;
    #init;
    #closed = false;
    observationRunner;
    executionEngine;
    scheduler;
    gitIsolation;
    workspacePathForTask;
    /** Host workspace registry creator; absent when the host cannot create workspaces. */
    workspaceCreator;
    constructor(options) {
        this.store = options.store;
        this.#now = options.now ?? (() => Date.now());
    }
    /** Load the ledger once; concurrent callers share the same promise. */
    init() {
        this.#init ??= this.store.load().then(() => undefined);
        return this.#init;
    }
    async ready() {
        await this.init();
        return this.store.snapshot;
    }
    get revision() {
        return this.store.snapshot.revision;
    }
    snapshot() {
        return this.store.snapshot;
    }
    subscribe(listener) {
        return this.store.subscribe(listener);
    }
    async dispatch(op, payload = {}, options = {}) {
        await this.ready();
        if (!isRecord(payload))
            invalid("payload must be an object");
        const actorKind = options.actorKind ?? "user";
        try {
            switch (op) {
                case "task.create": return await this.#create(payload, options);
                case "task.update": return await this.#update(payload, actorKind);
                case "task.move": return await this.#move(payload, actorKind);
                case "task.claim": return await this.#claim(payload);
                case "task.comment_add": return await this.#comment(payload, actorKind);
                case "task.checklist": return await this.#checklist(payload, actorKind);
                case "task.accept": return await this.#accept(payload, actorKind);
                case "task.reject": return await this.#reject(payload, actorKind);
                case "task.release": return await this.#release(payload);
                case "task.retry_continue": return await this.#retryContinue(payload, actorKind);
                case "task.clear_waiting": return await this.#clearWaiting(payload, actorKind);
                case "task.execution_report": return await this.#executionReport(payload, actorKind);
                case "execution.start": return await this.#executionStart(payload);
                case "execution.stop": return await this.#executionStop(payload);
                case "execution.retry": return await this.#executionRetry(payload);
                case "execution.resume": return await this.#executionResume(payload);
                case "settings.get": return { data: { settings: readUnifiedSettings(this.store.snapshot), defaults: DEFAULT_UNIFIED_SETTINGS }, revision: this.store.snapshot.revision };
                case "settings.update": return await this.#settingsUpdate(payload);
                case "progress.update": {
                    if (actorKind !== "user")
                        throw new TaskCenterError("forbidden", "仅用户可调整自动执行策略", 403);
                    return await this.#progressUpdate(payload);
                }
                case "progress.sort": return await this.#progressSort(payload);
                case "progress.preview":
                case "group.preview": {
                    const workspaceId = requireString(payload.workspaceId, "workspaceId");
                    const sortBy = normalizeTaskSort(payload.sortBy);
                    const rows = op === "progress.preview"
                        ? progressPreview(this.store.snapshot, workspaceId, sortBy)
                        : groupCandidates(this.store.snapshot, workspaceId, sortBy);
                    return { data: rows.map(({ id, title, version, isolation, permission, subagent }) => ({ id, title, version, isolation, permission, subagent })), revision: this.revision };
                }
                case "group.create": return await this.#groupCreate(payload);
                case "group.update": return await this.#groupUpdate(payload);
                case "group.cancel": return await this.#groupCancel(payload);
                case "group.plan": return { data: planGroups({ groups: readExecutionGroups(this.store.snapshot), tasks: this.store.snapshot.tasks, globalMaxConcurrency: readUnifiedSettings(this.store.snapshot).maxConcurrent }), revision: this.store.snapshot.revision };
                case "workspace.create": {
                    if (actorKind !== "user")
                        throw new TaskCenterError("forbidden", "仅用户可创建工作区", 403);
                    return await this.#workspaceCreate(payload);
                }
                case "workspace.reassign": {
                    if (actorKind !== "user")
                        throw new TaskCenterError("forbidden", "仅用户可调整任务所属工作区", 403);
                    return await this.#workspaceReassign(payload);
                }
                case "workspace.remove": {
                    if (actorKind !== "user")
                        throw new TaskCenterError("forbidden", "仅用户可移除项目工作区", 403);
                    return await this.#workspaceRemove(payload);
                }
                case "workspace.restore": {
                    if (actorKind !== "user")
                        throw new TaskCenterError("forbidden", "仅用户可恢复项目工作区", 403);
                    return await this.#workspaceRestore(payload);
                }
                case "task.delete": return await this.#delete(payload);
                case "task.restore": return await this.#restore(payload);
                case "git.merge": return await this.#gitMerge(payload);
                case "git.cleanup": return await this.#gitCleanup(payload);
                case "backup.list": return await this.#backupList();
                case "backup.restore": return await this.#backupRestore(payload);
                case "observation.scan.start": {
                    if (this.observationRunner === undefined) {
                        throw new TaskCenterError("not-configured", "observation engine is not attached", 501);
                    }
                    if (this.observationRunner.running)
                        throw new TaskCenterError("conflict", "已有会话扫描正在运行", 409);
                    const workspaceId = payload.workspaceId === undefined ? undefined : requireString(payload.workspaceId, "workspaceId");
                    const report = await this.observationRunner.start(payload.mode === "full" ? "full" : "incremental", workspaceId);
                    return { data: report, revision: this.store.snapshot.revision };
                }
                case "observation.scan.cancel": {
                    const cancelling = this.observationRunner?.cancel() ?? false;
                    return { data: { cancelling }, revision: this.store.snapshot.revision };
                }
                default: throw new TaskCenterError("unknown-command", `unknown command: ${op}`, 400);
            }
        }
        catch (error) {
            if (error instanceof LedgerVersionConflictError) {
                throw new TaskCenterError("revision-conflict", error.message, 409);
            }
            if (error instanceof LedgerTaskNotFoundError)
                throw new TaskCenterError("not-found", error.message, 404);
            if (error instanceof TaskDomainError)
                throw mapDomainError(error);
            throw error;
        }
    }
    async #create(payload, options = {}) {
        const title = requireString(payload.title, "title");
        validateExecutionFields(payload);
        const status = payload.status === undefined ? "backlog" : payload.status;
        if (status !== "backlog" && status !== "todo")
            invalid("task.create status must be backlog or todo");
        const priority = payload.priority ?? "P2";
        if (!TASK_PRIORITIES.includes(priority))
            invalid("priority must be P0..P3");
        const origin = payload.origin ?? "manual";
        if (!TASK_ORIGINS.includes(origin))
            invalid("invalid origin");
        const tags = payload.tags ?? [];
        if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string"))
            invalid("tags must be a string array");
        const workspaceId = payload.workspaceId === undefined ? "inbox" : requireString(payload.workspaceId, "workspaceId");
        for (const field of ["description", "prompt"]) {
            if (payload[field] !== undefined && typeof payload[field] !== "string")
                invalid(`${field} must be a string`);
        }
        if (payload.blockedBy !== undefined && (!Array.isArray(payload.blockedBy) || payload.blockedBy.some((id) => typeof id !== "string"))) {
            invalid("blockedBy must be a string array");
        }
        if (payload.blocked !== undefined && typeof payload.blocked !== "boolean")
            invalid("blocked must be a boolean");
        if (payload.waitingForHuman !== undefined && typeof payload.waitingForHuman !== "boolean")
            invalid("waitingForHuman must be a boolean");
        if (payload.waitingReason !== undefined && typeof payload.waitingReason !== "string")
            invalid("waitingReason must be a string");
        const now = this.#now();
        const id = `t_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
        const actor = options.actorKind === undefined || options.actorKind === "user"
            ? { kind: "user" }
            : { kind: "agent", sessionId: options.sessionId };
        const task = {
            schemaVersion: 3,
            id,
            title: title.trim(),
            description: typeof payload.description === "string" ? payload.description : "",
            prompt: typeof payload.prompt === "string" ? payload.prompt : "",
            workspaceId,
            status: status,
            blocked: payload.blocked === true,
            priority: priority,
            tags: [...tags],
            origin: origin,
            lockedFields: [],
            comments: [],
            executions: [],
            version: 1,
            createdAt: now,
            updatedAt: now,
            createdBy: actor,
            updatedBy: actor,
        };
        if (payload.waitingForHuman === true) {
            task.waitingForHuman = true;
            task.waitingReason = typeof payload.waitingReason === "string" ? payload.waitingReason : "";
        }
        if (typeof payload.notes === "string")
            task.notes = payload.notes;
        if (typeof payload.acceptanceCriteria === "string")
            task.acceptanceCriteria = payload.acceptanceCriteria;
        if (typeof payload.dueDate === "string" || payload.dueDate === null)
            task.dueDate = payload.dueDate;
        if (Array.isArray(payload.checklist)) {
            if (payload.checklist.length > 30 || payload.checklist.some((item) => typeof item !== "string" || item.length === 0 || item.length > 200)) {
                invalid("checklist must be 1..30 non-empty strings of at most 200 chars");
            }
            task.checklist = payload.checklist.map((text) => ({
                id: `ch_${randomUUID().replaceAll("-", "").slice(0, 10)}`,
                text,
                checked: false,
            }));
        }
        const unifiedDefaults = readUnifiedSettings(this.store.snapshot);
        task.permission = unifiedDefaults.defaultPermission;
        task.isolation = unifiedDefaults.defaultIsolation;
        for (const field of ["execution", "model", "permission", "isolation", "subagent", "presetId", "branch", "branches"]) {
            if (payload[field] !== undefined)
                task[field] = payload[field];
        }
        const out = await this.store.mutate("task.create", (draft) => {
            if (draft.tasks.some((candidate) => candidate.id === id))
                invalid("generated task id collided; retry");
            draft.tasks.push(task);
            if (Array.isArray(payload.blockedBy))
                task.blockedBy = validateBlockedBy(draft, id, payload.blockedBy);
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #update(payload, actorKind) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const patch = payload.patch;
        if (!isRecord(patch))
            invalid("patch must be an object");
        if ("status" in patch)
            invalid("use task.move to change status");
        const allowed = new Set([
            "title", "description", "prompt", "priority", "tags", "dueDate", "notes",
            "acceptanceCriteria", "projectId", "blocked", "blockedBy", "waitingForHuman",
            "waitingReason", "lockedFields", "origin", "attention", "completionBasis",
            "permission", "model", "presetId", "isolation", "subagent", "execution",
        ]);
        const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
        if (unknown.length > 0)
            invalid(`unsupported fields: ${unknown.join(", ")}`);
        if (actorKind !== "user") {
            const executionFields = ["model", "presetId", "permission", "isolation", "subagent", "execution"].filter((key) => key in patch);
            if (executionFields.length > 0)
                invalid(`only the user can edit execution fields: ${executionFields.join(", ")}`);
        }
        if (patch.title !== undefined)
            requireString(patch.title, "title");
        if (patch.priority !== undefined && !TASK_PRIORITIES.includes(patch.priority))
            invalid("priority must be P0..P3");
        if (patch.origin !== undefined && (actorKind !== "user" || !TASK_ORIGINS.includes(patch.origin)))
            invalid("invalid origin");
        if (patch.tags !== undefined && (!Array.isArray(patch.tags) || patch.tags.some((tag) => typeof tag !== "string")))
            invalid("tags must be a string array");
        if (patch.lockedFields !== undefined && (!Array.isArray(patch.lockedFields) || patch.lockedFields.some((f) => typeof f !== "string")))
            invalid("lockedFields must be a string array");
        if (patch.waitingForHuman !== undefined && typeof patch.waitingForHuman !== "boolean")
            invalid("waitingForHuman must be a boolean");
        if (patch.waitingReason !== undefined && typeof patch.waitingReason !== "string")
            invalid("waitingReason must be a string");
        if (patch.blocked !== undefined && typeof patch.blocked !== "boolean")
            invalid("blocked must be a boolean");
        validateExecutionFields(patch);
        const out = await this.store.mutateTask(id, ifVersion, "task.update", (task, draft) => {
            assertEditable(task, ["execution", "model", "presetId", "isolation", "subagent", "permission", "blockedBy"].some((key) => key in patch));
            if (Array.isArray(patch.blockedBy)) {
                patch.blockedBy = validateBlockedBy(draft, task.id, patch.blockedBy);
            }
            else if (patch.blockedBy !== undefined) {
                invalid("blockedBy must be an array");
            }
            for (const key of allowed) {
                if (patch[key] !== undefined && (actorKind === "user" || (!task.lockedFields.includes(key) && key !== "lockedFields"))) {
                    task[key] = patch[key];
                }
            }
            if (patch.waitingForHuman === false)
                delete task.waitingReason;
            task.updatedAt = this.#now();
            task.version += 1;
            task.updatedBy = actorKind === "user" ? { kind: "user" } : { kind: "agent", sessionId: payload.sessionId };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #move(payload, actorKind) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const to = payload.to;
        if (typeof to !== "string" || !TASK_STATUSES.includes(to))
            invalid("to must be a Task v3 status");
        if (to === "done")
            return this.#accept(payload, actorKind);
        const out = await this.store.mutateTask(id, ifVersion, "task.move", (task) => {
            assertEditable(task, true);
            transitionTask(task, to, actorKind, this.#now());
            if (to !== "in_progress") {
                delete task.claimedBy;
                delete task.claimedAt;
            }
            task.updatedBy = actorKind === "user" ? { kind: "user" } : { kind: "agent", sessionId: payload.sessionId };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #claim(payload) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const sessionId = requireString(payload.sessionId, "sessionId");
        const workspaceId = requireString(payload.workspaceId, "workspaceId");
        const out = await this.store.mutateTask(id, ifVersion, "task.claim", (task, draft) => {
            assertEditable(task, true);
            if (task.blocked)
                throw new TaskCenterError("conflict", "任务处于阻塞状态", 409);
            const gate = gateBlock(draft.tasks, task, "agent", draft.settings);
            if (!gate.allowed)
                throw new TaskCenterError(gate.code ?? "conflict", gate.reason ?? "blocked", 409);
            claimTask(task, { workspaceId, sessionId, now: this.#now() });
            task.updatedBy = { kind: "agent", sessionId };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #comment(payload, actorKind) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const body = requireString(payload.body, "body");
        const out = await this.store.mutateTask(id, ifVersion, "task.comment_add", (task) => {
            assertEditable(task);
            const author = actorKind === "user"
                ? { kind: "user" }
                : { kind: "agent", sessionId: payload.sessionId };
            const comment = {
                id: `c_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
                body,
                author,
                createdAt: this.#now(),
            };
            task.comments.push(comment);
            task.updatedAt = this.#now();
            if (wantsVersionBump(payload))
                task.version += 1;
            task.updatedBy = author;
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #checklist(payload, actorKind) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const action = payload.action;
        if (action !== "add" && action !== "check" && action !== "uncheck")
            invalid("action must be add | check | uncheck");
        const out = await this.store.mutateTask(id, ifVersion, "task.checklist", (task) => {
            assertEditable(task);
            if (task.status === "archived")
                invalid("archived tasks are immutable");
            const checklist = [...(task.checklist ?? [])];
            if (action === "add") {
                const items = payload.items;
                if (!Array.isArray(items) || items.length === 0 || items.length > 10 || items.some((item) => typeof item !== "string" || item.trim().length === 0 || item.length > 200)) {
                    invalid("items must carry 1..10 non-empty texts of at most 200 chars");
                }
                if (checklist.length + items.length > 30)
                    invalid("checklist may hold at most 30 items");
                for (const text of items)
                    checklist.push({ id: `ch_${randomUUID().replaceAll("-", "").slice(0, 10)}`, text, checked: false });
            }
            else {
                const itemId = requireString(payload.itemId, "itemId");
                const item = checklist.find((candidate) => candidate.id === itemId);
                if (item === undefined)
                    throw new TaskCenterError("not-found", `no checklist item ${itemId}`, 404);
                if (action === "check") {
                    item.checked = true;
                    item.checkedBy = actorKind === "user" ? { kind: "user" } : { kind: "agent", sessionId: payload.sessionId };
                    item.checkedAt = this.#now();
                    if (typeof payload.note === "string" && payload.note.trim())
                        item.note = payload.note.trim().slice(0, 400);
                }
                else {
                    item.checked = false;
                    delete item.checkedBy;
                    delete item.checkedAt;
                    delete item.note;
                }
            }
            task.checklist = checklist;
            if (wantsVersionBump(payload))
                task.version += 1;
            task.updatedAt = this.#now();
            task.updatedBy = actorKind === "user" ? { kind: "user" } : { kind: "agent", sessionId: payload.sessionId };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #accept(payload, actorKind) {
        if (actorKind !== "user")
            throw new TaskCenterError("human-only-done", "done is a human-only acceptance action", 403);
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const confirmUnchecked = payload.confirmUnchecked === true;
        const out = await this.store.mutateTask(id, ifVersion, "task.accept", (task) => {
            assertEditable(task, true);
            assertStatusTransition(task.status, "done", actorKind);
            if (task.status === "in_review" && (task.checklist ?? []).some((item) => !item.checked) && !confirmUnchecked) {
                throw new TaskCenterError("unchecked-checklist", "acceptance checklist has unchecked items; pass confirmUnchecked:true to accept anyway", 409);
            }
            transitionTask(task, "done", "user", this.#now());
            delete task.claimedBy;
            delete task.claimedAt;
            delete task.waitingReason;
            task.waitingForHuman = false;
            task.attention = null;
            const reportExecution = [...task.executions].reverse().find((execution) => execution?.report);
            task.review = {
                ...(task.review ?? {}), requiresHuman: false, acceptedAt: this.#now(), acceptedBy: "user",
                ...(reportExecution ? { reportExecutionId: reportExecution.id } : {}),
            };
            task.history = [...(task.history ?? []), {
                    kind: "accepted", by: "user", at: this.#now(),
                    note: reportExecution ? `accepted with report ${String(reportExecution.id)}` : "accepted without report",
                }];
            task.updatedBy = { kind: "user" };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #reject(payload, actorKind) {
        if (actorKind !== "user")
            throw new TaskCenterError("human-only-done", "only the owner can reject an acceptance", 403);
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const reason = requireString(payload.reason, "reason");
        if (reason.length > 4000)
            invalid("reason must be at most 4000 characters");
        const out = await this.store.mutateTask(id, ifVersion, "task.reject", (task) => {
            assertEditable(task, true);
            if (task.status !== "in_review")
                invalid("只能退回待验收任务");
            transitionTask(task, "in_progress", "user", this.#now());
            delete task.claimedBy;
            delete task.claimedAt;
            task.review = { ...(task.review ?? {}), lastRejectionReason: reason, rejectedAt: this.#now(), rejectedBy: "user" };
            task.history = [...(task.history ?? []), { kind: "rejected", by: "user", at: this.#now(), note: reason }];
            task.updatedBy = { kind: "user" };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #retryContinue(payload, actorKind) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const out = await this.store.mutateTask(id, ifVersion, "task.retry_continue", (task) => {
            if (task.trashedAt !== undefined)
                invalid("trashed task cannot continue");
            const latest = [...task.executions].reverse().find(Boolean);
            if (latest === undefined)
                throw new TaskCenterError("conflict", "no execution to continue", 409);
            if (!["failed", "interrupted", "canceled"].includes(String(latest.outcome)))
                throw new TaskCenterError("conflict", "only failed, interrupted or canceled executions can be continued", 409);
            resetRetryBudget(task, this.#now());
            task.version += 1;
            task.waitingForHuman = false;
            delete task.waitingReason;
            task.updatedAt = this.#now();
            task.updatedBy = actorKind === "user" ? { kind: "user" } : { kind: "agent", sessionId: payload.sessionId };
            return String(latest.id);
        });
        let executionId;
        if (this.executionEngine !== undefined) {
            const resumed = await this.executionEngine.retry(out.result, { sortBy: normalizeTaskSort(payload.sortBy) });
            executionId = resumed.executionId;
        }
        const fresh = (await this.getTask(id)).data;
        return { data: { ...fresh, resumed: executionId !== undefined, ...(executionId ? { executionId } : {}) }, revision: this.store.snapshot.revision };
    }
    async #clearWaiting(payload, actorKind) {
        if (actorKind !== "user")
            throw new TaskCenterError("forbidden", "仅用户可清理等待人工状态", 403);
        let workspaceId;
        if (payload.workspaceId !== undefined) {
            if (typeof payload.workspaceId !== "string" || payload.workspaceId.trim().length === 0) {
                invalid("workspaceId must be a non-empty string");
            }
            workspaceId = payload.workspaceId;
        }
        const matches = (task) => task.trashedAt === undefined
            && (task.waitingForHuman === true || task.waitingReason !== undefined)
            && (workspaceId === undefined || task.workspaceId === workspaceId);
        const workspaceField = workspaceId === undefined ? {} : { workspaceId };
        if (!this.store.snapshot.tasks.some(matches)) {
            return { data: { cleared: 0, retried: 0, taskIds: [], ...workspaceField }, revision: this.store.snapshot.revision };
        }
        const now = this.#now();
        const out = await this.store.mutate("task.clear_waiting", (draft) => {
            const targets = draft.tasks.filter(matches);
            for (const task of targets) {
                task.waitingForHuman = false;
                delete task.waitingReason;
                task.version += 1;
                task.updatedAt = now;
                task.updatedBy = { kind: "user" };
                task.history = [...(task.history ?? []), { kind: "waiting_cleared", by: "user", at: now, note: "cleared waiting-for-human by user" }];
                const latest = task.executions.at(-1);
                if (latest && ["failed", "interrupted", "canceled"].includes(String(latest.outcome))) {
                    resetRetryBudget(task, now);
                }
            }
            return { cleared: targets.length, taskIds: targets.map((task) => task.id), ...workspaceField };
        });
        let retried = 0;
        if (out.result.cleared > 0 && this.executionEngine !== undefined) {
            if (typeof this.executionEngine.recoverRetryableFailures === "function") {
                retried = await this.executionEngine.recoverRetryableFailures({ taskIds: out.result.taskIds, immediate: true });
            }
            this.executionEngine.wakeQueue();
        }
        return { data: { ...out.result, retried }, revision: this.store.snapshot.revision };
    }
    async #executionReport(payload, actorKind) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const summary = requireString(payload.summary, "summary");
        const list = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, 30).map((item) => item.slice(0, 1000)) : [];
        const report = { summary: summary.slice(0, 4000) };
        for (const [key, value] of Object.entries({ changedFiles: payload.changedFiles, checks: payload.checks, artifacts: payload.artifacts })) {
            const items = list(value);
            if (items.length > 0)
                report[key] = items;
        }
        if (typeof payload.risk === "string" && payload.risk.trim())
            report.risk = payload.risk.slice(0, 1000);
        const out = await this.store.mutateTask(id, ifVersion, "task.execution_report", (task) => {
            if (task.trashedAt !== undefined)
                invalid("trashed task cannot take a report");
            const execution = [...task.executions].reverse().find(Boolean);
            if (execution === undefined)
                throw new TaskCenterError("conflict", "no execution record to attach the report to", 409);
            execution.report = report;
            task.version += 1;
            task.updatedAt = this.#now();
            task.updatedBy = actorKind === "user" ? { kind: "user" } : { kind: "agent", sessionId: payload.sessionId };
            return { taskId: id, executionId: String(execution.id), report };
        });
        return { data: out.result, revision: out.revision };
    }
    async #release(payload) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const out = await this.store.mutateTask(id, ifVersion, "task.release", (task) => {
            assertEditable(task, true);
            if (task.status !== "in_progress" || task.claimedBy === undefined) {
                throw new TaskCenterError("conflict", "task has no active claim to release", 409);
            }
            transitionTask(task, "todo", "user", this.#now());
            delete task.claimedBy;
            delete task.claimedAt;
            task.updatedBy = { kind: "user" };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    #execution(id) {
        if (this.executionEngine === undefined)
            throw new TaskCenterError("not-configured", "execution backend is not attached", 501);
        return this.executionEngine;
    }
    async #executionStart(payload) {
        const id = requireString(payload.id, "id");
        const promoteBacklog = payload.promoteBacklog === true;
        const ifVersion = payload.ifVersion === undefined && !promoteBacklog ? undefined : requireIfVersion(payload);
        const outcome = await this.#execution(id).startTask(id, {
            ifVersion, promoteBacklog, reusePreviousSession: true, sortBy: normalizeTaskSort(payload.sortBy),
        });
        return { data: outcome, revision: this.store.snapshot.revision };
    }
    async #executionStop(payload) {
        const executionId = requireString(payload.executionId, "executionId");
        const stopped = await this.#execution(executionId).stop(executionId);
        return { data: { stopped }, revision: this.store.snapshot.revision };
    }
    async #executionRetry(payload) {
        const executionId = requireString(payload.executionId, "executionId");
        const outcome = await this.#execution(executionId).retry(executionId, { sortBy: normalizeTaskSort(payload.sortBy) });
        return { data: outcome, revision: this.store.snapshot.revision };
    }
    async #executionResume(payload) {
        const executionId = requireString(payload.executionId, "executionId");
        const outcome = await this.#execution(executionId).resume(executionId, { sortBy: normalizeTaskSort(payload.sortBy) });
        return { data: outcome, revision: this.store.snapshot.revision };
    }
    async #settingsUpdate(payload) {
        if (payload.patch === undefined)
            throw new TaskCenterError("invalid-input", "settings.update requires a patch object", 400);
        const out = await this.store.mutate("settings.update", (draft) => {
            const current = readUnifiedSettings(draft);
            let next;
            try {
                next = applySettingsPatch(current, payload.patch);
            }
            catch (error) {
                throw new TaskCenterError("invalid-input", error instanceof Error ? error.message : String(error), 400);
            }
            draft.settings = { ...(draft.settings ?? {}), unified: next };
            return next;
        });
        return { data: out.result, revision: out.revision };
    }
    async #progressSort(payload) {
        const sortBy = normalizeTaskSort(payload.sortBy);
        if (sortBy === undefined)
            invalid("invalid sort order");
        if (this.store.snapshot.settings?.progressSort === sortBy)
            return { data: { sortBy }, revision: this.store.snapshot.revision };
        const out = await this.store.mutate("progress.sort", (draft) => {
            draft.settings = { ...draft.settings, progressSort: sortBy };
            return { sortBy };
        });
        this.executionEngine?.wakeQueue();
        return { data: out.result, revision: out.revision };
    }
    async #progressUpdate(payload) {
        const workspaceId = requireString(payload.workspaceId, "workspaceId");
        const policy = payload.policy;
        if (policy !== "manual" && policy !== "serial" && policy !== "parallel")
            invalid("invalid progress policy");
        if (policy !== "manual")
            this.#execution(workspaceId);
        const requestedSort = normalizeTaskSort(payload.sortBy);
        const out = await this.store.mutate("progress.update", (draft) => {
            const sortBy = requestedSort ?? readTaskSort(draft);
            if (policy !== "manual") {
                const rows = progressPreview(draft, workspaceId, sortBy);
                const confirmed = payload.confirmed;
                if (!Array.isArray(confirmed) || confirmed.length !== rows.length
                    || rows.some((row, i) => confirmed[i]?.id !== row.id || confirmed[i]?.version !== row.version)) {
                    throw new TaskCenterError("conflict", "进行中任务已变化，请重新核对", 409);
                }
            }
            const policies = { ...draft.settings?.progressPolicies, [workspaceId]: policy };
            if (policy === "manual")
                delete policies[workspaceId];
            draft.settings = { ...draft.settings, progressPolicies: policies, ...(requestedSort ? { progressSort: requestedSort } : {}) };
            return { workspaceId, policy };
        });
        return { data: out.result, revision: out.revision };
    }
    async #groupCreate(payload) {
        const title = requireString(payload.title, "title");
        const policy = payload.policy === "parallel" ? "parallel" : payload.policy === "serial" ? "serial" : undefined;
        if (policy === undefined)
            invalid("group policy must be serial | parallel");
        if (payload.run === true) {
            const workspaceId = requireString(payload.workspaceId, "workspaceId");
            this.#execution(workspaceId);
            const out = await this.store.mutate("group.start", (draft) => {
                const rows = groupCandidates(draft, workspaceId, normalizeTaskSort(payload.sortBy));
                if (!rows.length)
                    invalid("当前工作区没有可执行的待办任务");
                const confirmed = payload.confirmed;
                if (!Array.isArray(confirmed) || confirmed.length !== rows.length
                    || rows.some((row, i) => confirmed[i]?.id !== row.id || confirmed[i]?.version !== row.version)) {
                    throw new TaskCenterError("conflict", "待办任务已变化，请重新核对执行列表", 409);
                }
                const now = this.#now();
                const group = createGroup({
                    title, policy, workspaceId, taskIds: rows.map((task) => task.id),
                    gateOn: gateSettings(draft.settings).gateOn, onFailure: "halt",
                }, now);
                group.startedAt = now;
                group.confirmedWork = Object.fromEntries(rows.map((task) => [task.id, workFingerprint(task)]));
                draft.settings = { ...draft.settings, executionGroups: [...readExecutionGroups(draft), group] };
                return clonePlain(group);
            });
            return { data: out.result, revision: out.revision };
        }
        let workspaceId;
        let taskIds;
        if (typeof payload.workspaceId === "string" && payload.workspaceId.length > 0) {
            workspaceId = payload.workspaceId;
            taskIds = this.store.snapshot.tasks
                .filter((task) => task.workspaceId === workspaceId && task.trashedAt === undefined && task.status !== "canceled" && task.status !== "archived")
                .map((task) => task.id);
            if (taskIds.length === 0)
                invalid(`workspace has no active tasks for a group: ${workspaceId}`);
        }
        else {
            taskIds = payload.taskIds;
            if (!Array.isArray(taskIds) || taskIds.some((id) => typeof id !== "string"))
                invalid("taskIds must be an array of strings (or pass workspaceId)");
            if (taskIds.length === 0)
                invalid("group requires at least one task");
            for (const id of taskIds)
                if (!this.store.snapshot.tasks.some((task) => task.id === id))
                    invalid(`task not found: ${id}`);
        }
        let group;
        try {
            group = createGroup({
                title, policy: policy, taskIds: taskIds,
                ...(workspaceId !== undefined ? { workspaceId } : {}),
                ...(payload.maxConcurrency !== undefined ? { maxConcurrency: Number(payload.maxConcurrency) } : {}),
                ...(payload.gateOn === "in_review" || payload.gateOn === "done" ? { gateOn: payload.gateOn } : {}),
                onFailure: payload.onFailure === "continue" ? "continue" : "halt",
            }, this.#now());
        }
        catch (error) {
            invalid(error instanceof Error ? error.message : String(error));
        }
        const out = await this.store.mutate("group.create", (draft) => {
            const groups = readExecutionGroups(draft);
            groups.push(group);
            draft.settings = { ...(draft.settings ?? {}), executionGroups: groups };
            return clonePlain(group);
        });
        return { data: out.result, revision: out.revision };
    }
    async #groupUpdate(payload) {
        const id = requireString(payload.id, "id");
        const patch = payload.patch;
        if (typeof patch !== "object" || patch === null || Array.isArray(patch))
            invalid("patch must be an object");
        const allowed = ["title", "taskIds", "maxConcurrency", "gateOn", "onFailure", "paused"];
        for (const key of Object.keys(patch))
            if (!allowed.includes(key))
                invalid(`unknown group patch field: ${key}`);
        const out = await this.store.mutate("group.update", (draft) => {
            const groups = readExecutionGroups(draft);
            const existing = groups.find((group) => group.id === id);
            if (existing === undefined)
                throw new TaskCenterError("not-found", `group ${id} not found`, 404);
            if (existing.startedAt !== undefined && (Object.keys(patch).some((key) => key !== "paused")
                || typeof patch.paused !== "boolean" || existing.cancelledAt !== undefined || existing.finishedAt !== undefined)) {
                invalid("已启动的执行组只可暂停或继续，已结束的组不可修改");
            }
            const next = updateGroup(groups, id, patch, this.#now());
            draft.settings = { ...(draft.settings ?? {}), executionGroups: next };
            return clonePlain(next.find((group) => group.id === id));
        });
        return { data: out.result, revision: out.revision };
    }
    async #groupCancel(payload) {
        const id = requireString(payload.id, "id");
        const out = await this.store.mutate("group.cancel", (draft) => {
            const groups = readExecutionGroups(draft);
            if (!groups.some((group) => group.id === id))
                throw new TaskCenterError("not-found", `group ${id} not found`, 404);
            const next = cancelGroup(groups, id, this.#now());
            draft.settings = { ...(draft.settings ?? {}), executionGroups: next };
            return clonePlain(next.find((group) => group.id === id));
        });
        return { data: out.result, revision: out.revision };
    }
    async #workspaceCreate(payload) {
        const workspacePath = requireString(payload.path, "path").trim();
        if (payload.title !== undefined && typeof payload.title !== "string")
            invalid("title must be a string");
        const title = typeof payload.title === "string" && payload.title.trim().length > 0 ? payload.title.trim() : undefined;
        if (this.workspaceCreator === undefined) {
            throw new TaskCenterError("not-configured", "无法创建新工作区：当前宿主未提供工作区注册表", 501);
        }
        let created;
        try {
            created = await this.workspaceCreator(title === undefined ? { path: workspacePath } : { path: workspacePath, title });
        }
        catch (error) {
            if (error instanceof TaskCenterError)
                throw error;
            throw new TaskCenterError("invalid-input", error instanceof Error ? error.message : String(error), 400);
        }
        if (!created || typeof created.id !== "string" || created.id.length === 0)
            invalid("host did not return a workspace");
        return {
            data: { workspace: { id: created.id, ...(typeof created.title === "string" ? { title: created.title } : {}), ...(typeof created.path === "string" ? { path: created.path } : {}) } },
            revision: this.store.snapshot.revision,
        };
    }
    async #workspaceReassign(payload) {
        const from = requireString(payload.from, "from");
        const to = requireString(payload.to, "to");
        if (from === to)
            invalid("from 与 to 不能相同");
        const now = this.#now();
        const out = await this.store.mutate("workspace.reassign", (draft) => {
            const affected = draft.tasks.filter((task) => task.workspaceId === from);
            if (affected.some((task) => task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))) {
                throw new TaskCenterError("conflict", "任务正在排队或执行，请先停止运行中的任务再移动工作区", 409);
            }
            for (const task of affected) {
                task.workspaceId = to;
                delete task.workspacePath;
                delete task.workspaceTitle;
                task.version += 1;
                task.updatedAt = now;
                task.updatedBy = { kind: "user" };
                task.history = [...(task.history ?? []), { kind: "workspace_reassigned", from, to, at: now, by: "user" }];
            }
            const settings = (draft.settings ?? {});
            const policies = settings.progressPolicies;
            if (isRecord(policies) && Object.hasOwn(policies, from)) {
                const next = {};
                for (const [key, value] of Object.entries(policies)) {
                    if (key === from)
                        continue;
                    next[mapPolicyKey(key, from, to)] = value;
                }
                if (!Object.hasOwn(next, to))
                    next[to] = policies[from];
                settings.progressPolicies = next;
            }
            const groups = settings.executionGroups;
            if (Array.isArray(groups)) {
                for (const group of groups)
                    if (isRecord(group) && group.workspaceId === from)
                        group.workspaceId = to;
            }
            draft.settings = settings;
            return { moved: affected.length, from, to };
        });
        return { data: out.result, revision: out.revision };
    }
    async #workspaceRemove(payload) {
        const workspaceId = requireString(payload.workspaceId, "workspaceId");
        const now = this.#now();
        const out = await this.store.mutate("workspace.remove", (draft) => {
            const affected = draft.tasks.filter((task) => task.workspaceId === workspaceId && task.trashedAt === undefined);
            if (affected.some((task) => task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))) {
                throw new TaskCenterError("conflict", "任务正在排队或执行，请先停止运行中的任务再移除项目", 409);
            }
            for (const task of affected) {
                task.trashedAt = now;
                task.updatedAt = now;
                task.version += 1;
                task.updatedBy = { kind: "user" };
            }
            const settings = (draft.settings ?? {});
            const policies = settings.progressPolicies;
            if (isRecord(policies) && Object.hasOwn(policies, workspaceId)) {
                const next = { ...policies };
                delete next[workspaceId];
                settings.progressPolicies = next;
            }
            const dismissed = Array.isArray(settings.dismissedWorkspaces)
                ? settings.dismissedWorkspaces.filter((id) => typeof id === "string")
                : [];
            if (!dismissed.includes(workspaceId))
                settings.dismissedWorkspaces = [...dismissed, workspaceId];
            const records = Array.isArray(settings.dismissedWorkspaceRecords) ? settings.dismissedWorkspaceRecords.filter(isRecord) : [];
            if (!records.some((row) => row.workspaceId === workspaceId)) {
                const sample = draft.tasks.find((task) => task.workspaceId === workspaceId);
                records.push({
                    workspaceId,
                    ...(typeof sample?.workspaceTitle === "string" && sample.workspaceTitle ? { title: sample.workspaceTitle } : {}),
                    ...(typeof sample?.workspacePath === "string" && sample.workspacePath ? { path: sample.workspacePath } : {}),
                    removedAt: now,
                    removedTasks: affected.length,
                    taskIds: affected.map((task) => task.id),
                });
            }
            settings.dismissedWorkspaceRecords = records;
            draft.settings = settings;
            return { workspaceId, removed: affected.length };
        });
        return { data: out.result, revision: out.revision };
    }
    async #workspaceRestore(payload) {
        const workspaceId = requireString(payload.workspaceId, "workspaceId");
        const now = this.#now();
        const out = await this.store.mutate("workspace.restore", (draft) => {
            const settings = (draft.settings ?? {});
            const records = Array.isArray(settings.dismissedWorkspaceRecords) ? settings.dismissedWorkspaceRecords.filter(isRecord) : [];
            const record = records.find((row) => row.workspaceId === workspaceId);
            if (!clearDismissedWorkspace(settings, workspaceId))
                return { workspaceId, restored: false };
            if (record && Array.isArray(record.taskIds)) {
                for (const taskId of record.taskIds) {
                    if (typeof taskId !== "string")
                        continue;
                    const task = draft.tasks.find((row) => row.id === taskId);
                    if (task === undefined || task.trashedAt === undefined)
                        continue;
                    delete task.trashedAt;
                    task.updatedAt = now;
                    task.version += 1;
                    task.updatedBy = { kind: "user" };
                }
            }
            draft.settings = settings;
            return { workspaceId, restored: true };
        });
        return { data: out.result, revision: out.revision };
    }
    async #delete(payload) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const out = await this.store.mutateTask(id, ifVersion, "task.delete", (task) => {
            assertEditable(task, true);
            task.trashedAt = this.#now();
            task.updatedAt = this.#now();
            task.version += 1;
            task.updatedBy = { kind: "user" };
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    #gitWorkspacePath(task) {
        try {
            const resolved = this.workspacePathForTask?.(task);
            if (typeof resolved === "string" && resolved.length > 0)
                return resolved;
        }
        catch { /* resolver is optional */ }
        return task.workspacePath;
    }
    #gitConfigured(task) {
        assertEditable(task, true);
        if (this.gitIsolation === undefined)
            throw new TaskCenterError("not-configured", "git isolation is not configured", 501);
        const workspacePath = this.#gitWorkspacePath(task);
        if (workspacePath === undefined)
            invalid("task workspace path is unavailable");
        return { coordinator: this.gitIsolation, workspacePath: workspacePath };
    }
    #mapGitError(error) {
        if (error instanceof TaskCenterError)
            return error;
        const code = typeof error?.code === "string" ? error.code : "git-failed";
        const message = error instanceof Error ? error.message : String(error);
        return new TaskCenterError(code, message, 409);
    }
    /** Merge the task's prepared worktree branch(es) back into their source repositories. */
    async #gitMerge(payload) {
        const id = requireString(payload.id, "id");
        const task = this.store.snapshot.tasks.find((candidate) => candidate.id === id);
        if (task === undefined)
            taskNotFound(id);
        const { coordinator, workspacePath } = this.#gitConfigured(task);
        try {
            const result = await coordinator.merge(task, { workspacePath });
            return { data: result, revision: this.store.snapshot.revision };
        }
        catch (error) {
            throw this.#mapGitError(error);
        }
    }
    /** Remove the task's prepared worktree(s); refuses dirty worktrees. */
    async #gitCleanup(payload) {
        const id = requireString(payload.id, "id");
        const task = this.store.snapshot.tasks.find((candidate) => candidate.id === id);
        if (task === undefined)
            taskNotFound(id);
        const { coordinator, workspacePath } = this.#gitConfigured(task);
        try {
            const result = await coordinator.cleanup(task, { workspacePath });
            const revision = result.removed.length === 0 ? this.store.snapshot.revision : await this.store.mutate("git.cleanup", (draft) => {
                const target = draft.tasks.find((candidate) => candidate.id === id);
                if (target === undefined)
                    return;
                delete target.branch;
                delete target.branches;
                delete target.repos;
                target.updatedAt = this.#now();
            }).then((mutation) => mutation.revision);
            return { data: result, revision };
        }
        catch (error) {
            throw this.#mapGitError(error);
        }
    }
    async #restore(payload) {
        const id = requireString(payload.id, "id");
        const ifVersion = requireIfVersion(payload);
        const out = await this.store.mutateTask(id, ifVersion, "task.restore", (task, draft) => {
            if (task.trashedAt === undefined)
                invalid("task is not in the recycle bin");
            delete task.trashedAt;
            task.updatedAt = this.#now();
            task.version += 1;
            task.updatedBy = { kind: "user" };
            const settings = draft.settings;
            if (isRecord(settings))
                clearDismissedWorkspace(settings, task.workspaceId);
            return clonePlain(task);
        });
        return { data: out.result, revision: out.revision };
    }
    async #backupList() {
        const backups = await this.store.listBackups();
        return { data: { backups, backupDir: this.store.backupDir }, revision: this.store.snapshot.revision };
    }
    async #backupRestore(payload) {
        const file = requireString(payload.file, "file");
        const backupDir = path.resolve(this.store.backupDir);
        const resolved = path.resolve(file);
        if (!resolved.startsWith(backupDir + path.sep) || !(resolved.endsWith(".bak.json") || resolved.endsWith(".bak.sqlite"))) {
            invalid("backup file must be a .bak.json or .bak.sqlite file inside the backup directory");
        }
        try {
            const restored = await this.store.restoreBackup(resolved);
            return { data: restored, revision: restored.revision };
        }
        catch (error) {
            if (error instanceof LedgerFormatError)
                invalid(`cannot restore backup: ${error.message}`);
            if (error?.code === "ENOENT")
                throw new TaskCenterError("not-found", "backup file not found", 404);
            throw error;
        }
    }
    /** List tasks with optional exact-match filters (read-only convenience). */
    async listTasks(query = {}) {
        const ledger = await this.ready();
        if (query.status !== undefined && !TASK_STATUSES.includes(query.status))
            invalid("unknown status filter");
        let tasks = ledger.tasks;
        if (query.status !== undefined)
            tasks = tasks.filter((task) => task.status === query.status);
        if (query.workspaceId !== undefined)
            tasks = tasks.filter((task) => task.workspaceId === query.workspaceId);
        return { data: structuredClone(tasks), revision: ledger.revision };
    }
    /** Cursor-paginated task listing for large ledgers and external callers. */
    async listTasksPage(query = {}) {
        const ledger = await this.ready();
        if (query.status !== undefined && !TASK_STATUSES.includes(query.status))
            invalid("unknown status filter");
        let tasks = ledger.tasks;
        if (query.status !== undefined)
            tasks = tasks.filter((task) => task.status === query.status);
        if (query.workspaceId !== undefined)
            tasks = tasks.filter((task) => task.workspaceId === query.workspaceId);
        let limit = 50;
        if (query.limit !== undefined && query.limit !== null && String(query.limit).trim() !== "") {
            limit = Number(query.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > 500)
                invalid("limit must be an integer between 1 and 500");
        }
        let offset = 0;
        if (query.cursor !== undefined && query.cursor !== null && query.cursor !== "") {
            if (typeof query.cursor !== "string")
                invalid("cursor must be a string");
            try {
                const decoded = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
                if (!decoded || !Number.isInteger(decoded.offset) || decoded.offset < 0)
                    throw new Error("bad cursor");
                offset = decoded.offset;
            }
            catch {
                invalid("cursor is invalid");
            }
        }
        const items = tasks.slice(offset, offset + limit);
        const nextOffset = offset + items.length;
        const nextCursor = nextOffset < tasks.length
            ? Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64url")
            : null;
        return {
            data: { items: structuredClone(items), total: tasks.length, nextCursor },
            revision: ledger.revision,
        };
    }
    /** Net incremental task changes since a ledger revision, or resync when unavailable/unsafe. */
    async deltaSince(since) {
        if (!Number.isInteger(since) || since < 0)
            invalid("since must be a non-negative integer");
        const ledger = await this.ready();
        if (since === ledger.revision) {
            return {
                data: { resync: false, tasks: [], deleted: [], dependencyBlocks: blockedByDependency(ledger.tasks, ledger.settings) },
                revision: ledger.revision,
            };
        }
        if (since > ledger.revision) {
            return { data: { resync: true, tasks: [], deleted: [] }, revision: ledger.revision };
        }
        const entries = this.store.changesSince(since);
        let resync = entries.length === 0;
        if (!resync) {
            let expected = since + 1;
            for (const change of entries) {
                if (change.revision !== expected || change.ledgerChanged) {
                    resync = true;
                    break;
                }
                expected += 1;
            }
            if (!resync && expected !== ledger.revision + 1)
                resync = true;
        }
        if (resync)
            return { data: { resync: true, tasks: [], deleted: [] }, revision: ledger.revision };
        const upserts = new Set();
        const deletes = new Set();
        for (const change of entries) {
            for (const id of change.deleted) {
                deletes.add(id);
                upserts.delete(id);
            }
            for (const id of change.upserted) {
                upserts.add(id);
                deletes.delete(id);
            }
        }
        const lookup = this.store.getTask?.bind(this.store);
        const byId = lookup === undefined ? new Map(ledger.tasks.map((task) => [task.id, task])) : undefined;
        const tasks = [];
        for (const id of upserts) {
            const task = lookup !== undefined ? lookup(id) : byId.get(id);
            if (task !== undefined)
                tasks.push(structuredClone(task));
            else
                deletes.add(id);
        }
        return {
            data: {
                resync: false,
                tasks,
                deleted: [...deletes],
                dependencyBlocks: blockedByDependency(ledger.tasks, ledger.settings),
            },
            revision: ledger.revision,
        };
    }
    async getTask(id) {
        const ledger = await this.ready();
        const lookup = this.store.getTask?.bind(this.store);
        const task = lookup !== undefined ? lookup(id) : ledger.tasks.find((candidate) => candidate.id === id);
        if (task === undefined)
            taskNotFound(id);
        return { data: structuredClone(task), revision: ledger.revision };
    }
    async close() {
        this.#closed = true;
        try {
            this.store.close?.();
        }
        catch { /* ignore */ }
    }
    get closed() { return this.#closed; }
}
function mapDomainError(error) {
    const status = error.code === "claim-cross-workspace" ? 403
        : error.code === "invalid-transition" || error.code === "human-only-done" || error.code === "claim-invalid-status" || error.code === "claim-held" ? 409
            : 400;
    return new TaskCenterError(error.code, error.message, status);
}
export function taskCenterErrorStatus(error) {
    if (error instanceof TaskCenterError)
        return { status: error.status, code: error.code, message: error.message };
    return { status: 500, code: "internal", message: "internal error" };
}
//# sourceMappingURL=task-center.js.map