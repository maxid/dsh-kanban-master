/**
 * INT-205: the ten taskboard_* agent tools on the unified v3 ledger.
 *
 * Names, main arguments, error codes and the claim / review / done gates are
 * preserved from dsh-taskboard. Every write runs inside LedgerStore.mutate /
 * mutateTask (one serialized writer); any write with ifVersion re-checks it
 * against the fresh draft inside the queue, so stale callers never overwrite.
 */
import { randomUUID } from "node:crypto";
import { defineTool } from "./sdk.js";
import { TaskCenterError } from "./task-center.js";
import { TASK_STATUSES, URGENCY_TO_PRIORITY, priorityFromUrgency } from "../shared/task-v3.js";
import { TaskDomainError, claimTask, transitionTask } from "../shared/task-domain.js";
import { gateBlock } from "../shared/gates.js";
import { LedgerTaskNotFoundError, LedgerVersionConflictError } from "./ledger-store.js";
import { workspaceMainDirectory } from "./workspace-compat.js";
export const ERR = {
    notReady: "taskboard_not_ready",
    notFound: "not_found",
    versionConflict: "version_conflict",
    workspaceMismatch: "workspace_mismatch",
    invalidTransition: "invalid_transition",
    dependencyBlocked: "dependency_blocked",
    forbidden: "forbidden",
    requiresAgent: "unauthorized_actor",
    invalidInput: "invalid_input",
};
/** A tool failure whose message begins with a stable, model-readable code. */
export class ToolError extends Error {
    code;
    constructor(code, detail) {
        super(`Error: ${code}: ${detail}`);
        this.name = "ToolError";
        this.code = code;
    }
}
const MAX_CHECKLIST_ITEMS = 30;
const nowOf = (deps) => (deps.now ?? (() => Date.now()))();
const workspacesOf = (deps) => typeof deps.workspaces === "function" ? deps.workspaces() : deps.workspaces;
function caller(exec) {
    const context = exec;
    if (!context?.agent?.id)
        throw new ToolError(ERR.requiresAgent, "taskboard tools require a calling agent session");
    return { sessionId: context.agent.id, cwd: context.agent.session?.header?.cwd };
}
async function callerWorkspace(deps, exec) {
    const { cwd } = caller(exec);
    if (typeof cwd !== "string" || cwd.length === 0)
        return undefined;
    const face = workspacesOf(deps);
    if (face === undefined)
        return undefined;
    try {
        return (await face.resolveByPath(cwd))?.id;
    }
    catch {
        return undefined;
    }
}
async function resolveWorkspaceArg(deps, raw) {
    const face = workspacesOf(deps);
    if (face === undefined)
        return raw;
    try {
        if (face.get(raw) !== undefined)
            return raw;
        const resolved = await face.resolveByPath(raw);
        if (resolved !== undefined)
            return resolved.id;
    }
    catch { /* fall through to the raw id */ }
    return raw;
}
function holdGuard(task, sessionId) {
    if (task.trashedAt !== undefined)
        throw new ToolError(ERR.forbidden, "task is in the recycle bin");
    if (task.executions.some((run) => run.outcome === "queued"))
        throw new ToolError(ERR.forbidden, "task is queued for execution");
    if (task.status === "in_progress" && task.claimedBy !== undefined && task.claimedBy !== sessionId) {
        throw new ToolError(ERR.forbidden, `task is held by session ${task.claimedBy}`);
    }
}
function isDone(task) {
    return task.status === "done" || task.status === "archived";
}
function fail(error) {
    if (error instanceof ToolError)
        throw error;
    if (error instanceof TaskCenterError) {
        switch (error.code) {
            case "revision-conflict": throw new ToolError(ERR.versionConflict, error.message);
            case "not-found": throw new ToolError(ERR.notFound, error.message);
            case "human-only-done": throw new ToolError(ERR.forbidden, "done is a human-only acceptance action");
            case "invalid-transition": throw new ToolError(ERR.invalidTransition, error.message);
            case "claim-cross-workspace": throw new ToolError(ERR.workspaceMismatch, error.message);
            case "claim-invalid-status": throw new ToolError(ERR.invalidTransition, error.message);
            case "claim-held": throw new ToolError(ERR.forbidden, error.message);
            default: throw new ToolError(ERR.invalidInput, error.message);
        }
    }
    if (error instanceof TaskDomainError) {
        if (error.code === "human-only-done")
            throw new ToolError(ERR.forbidden, "done is a human-only acceptance action");
        if (error.code === "invalid-transition")
            throw new ToolError(ERR.invalidTransition, error.message);
        if (error.code === "claim-cross-workspace")
            throw new ToolError(ERR.workspaceMismatch, error.message);
        if (error.code === "claim-held")
            throw new ToolError(ERR.forbidden, error.message);
        throw new ToolError(ERR.invalidInput, error.message);
    }
    if (error instanceof LedgerVersionConflictError)
        throw new ToolError(ERR.versionConflict, error.message);
    if (error instanceof LedgerTaskNotFoundError)
        throw new ToolError(ERR.notFound, error.message);
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolError(ERR.invalidInput, message);
}
const clean = (value) => JSON.parse(JSON.stringify(value));
const urgencyOf = (priority) => priority === "P0" ? "urgent" : priority === "P3" ? "relaxed" : "normal";
function taskLine(t) {
    const bits = [
        t.id, t.status, t.priority ?? "", `v${t.version}`, t.workspaceId ?? "",
        t.blocked === true ? "blocked" : "", t.waitingForHuman === true ? "waiting-human" : "",
        t.claimedBy !== undefined ? `claimed:${String(t.claimedBy).slice(0, 24)}` : "",
        t.trashedAt !== undefined ? "trashed" : "",
    ].filter(Boolean);
    return `${bits.join(" · ")} — ${String(t.title ?? "")}`;
}
function taskDetail(t) {
    return `任务 ${t.id}（${t.status}，v${t.version}）：\n${JSON.stringify(clean(t), null, 2)}`;
}
function outputErrorText(error) {
    return [{ type: "text", text: error instanceof Error ? error.message : String(error) }];
}
/**
 * Register the ten taskboard_* tools on a tools registry face.
 * @returns disposers for unregistering (one per registered tool).
 */
export function registerTaskboardTools(ctx, deps, toolPrefix = "taskboard_") {
    const toolName = (suffix) => `${toolPrefix}${suffix}`;
    const disposers = [];
    const register = (tool) => {
        const dispose = ctx.tools.register(tool);
        if (typeof dispose === "function")
            disposers.push(dispose);
    };
    const service = deps.service;
    // ---------------------------------------------------------------- list
    register(defineTool({
        name: toolName("list"),
        description: "List task-board tasks. Filter by project (workspaceId), status, or urgency. Returns compact summaries (id, title, status, priority/urgency, version, claim owner). Check this before starting work to find claimable todo tasks in your project.",
        parameters: {
            workspaceId: { type: "string", description: "Filter by project: DSH workspace id, or that project's directory path." },
            status: { type: "string", description: "Filter by exact status (backlog/todo/in_progress/in_review/done/canceled/archived)." },
            urgency: { type: "string", description: "Filter by legacy urgency (urgent/normal/relaxed) mapped to P0/P1/P3." },
            includeTrashed: { type: "boolean", description: "Include soft-deleted tasks (default false)." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const v = value;
                const tasks = v.tasks ?? [];
                const head = `任务 ${tasks.length} 条（台账 rev ${v.revision ?? "?"}）`;
                if (tasks.length === 0)
                    return [{ type: "text", text: `${head}：无匹配任务。` }];
                return [{ type: "text", text: [head, ...tasks.map((task) => taskLine(task))].join("\n") }];
            },
        },
        async execute(args) {
            try {
                await service.ready();
                const workspaceId = args.workspaceId === undefined ? undefined : await resolveWorkspaceArg(deps, args.workspaceId);
                if (args.status !== undefined && !TASK_STATUSES.includes(args.status)) {
                    throw new ToolError(ERR.invalidInput, `unknown status ${JSON.stringify(args.status)}; expected one of ${TASK_STATUSES.join("/")}`);
                }
                let priorityFilter;
                if (args.urgency !== undefined) {
                    if (!Object.hasOwn(URGENCY_TO_PRIORITY, args.urgency))
                        throw new ToolError(ERR.invalidInput, `unknown urgency ${JSON.stringify(args.urgency)}`);
                    priorityFilter = priorityFromUrgency(args.urgency);
                }
                const ledger = service.snapshot();
                const tasks = ledger.tasks.filter((task) => (args.includeTrashed === true || task.trashedAt === undefined)
                    && (workspaceId === undefined || task.workspaceId === workspaceId)
                    && (args.status === undefined || task.status === args.status)
                    && (priorityFilter === undefined || task.priority === priorityFilter));
                return clean({
                    revision: ledger.revision,
                    tasks: tasks.map((task) => ({
                        id: task.id, title: task.title, status: task.status, priority: task.priority, urgency: urgencyOf(task.priority),
                        version: task.version, workspaceId: task.workspaceId, blocked: task.blocked,
                        waitingForHuman: task.waitingForHuman, waitingReason: task.waitingReason,
                        claimedBy: task.claimedBy, trashedAt: task.trashedAt,
                        commentCount: task.comments.length, checklist: task.checklist === undefined ? undefined
                            : { done: task.checklist.filter((item) => item.checked).length, total: task.checklist.length },
                    })),
                });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // ----------------------------------------------------------------- get
    register(defineTool({
        name: toolName("get"),
        description: "Read one task in full: description, prompt, project, urgency, status, comments, executions, checklist, version. Read this (and the comments) BEFORE claiming or starting work on a task.",
        parameters: { id: { type: "string", required: true, description: "Task id from the board." } },
        output: {
            schema: { type: "json" },
            render: (_args, value) => [{ type: "text", text: value.task === undefined ? "任务不存在。" : taskDetail(value.task) }],
        },
        async execute(args) {
            try {
                const { data: task } = await service.getTask(args.id);
                if (task.trashedAt !== undefined)
                    throw new ToolError(ERR.notFound, `no task ${args.id}`);
                return clean({ task });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // -------------------------------------------------------------- create
    register(defineTool({
        name: toolName("create"),
        description: "Create a task on the board. Required: title, workspaceId (project), urgency (urgent/normal/relaxed). Optional: description, prompt, blockedBy, status (default todo; backlog = not approved), checklist, waitingForHuman/waitingReason, execution/model (owner configuration; read-only afterwards). Do not track trivial requests as tasks.",
        parameters: {
            title: { type: "string", required: true, description: "Short imperative line (1..200 chars)." },
            workspaceId: { type: "string", required: true, description: "Project this task belongs to (DSH workspace id or path)." },
            urgency: { type: "string", required: true, description: "urgent (red) | normal (purple) | relaxed (blue)." },
            description: { type: "string", description: "What the task involves (plain text)." },
            prompt: { type: "string", description: "Extra execution instructions." },
            blockedBy: { type: "array", items: { type: "string" }, description: "Same-project prerequisite task IDs." },
            status: { type: "string", description: "Initial status; default todo. backlog = not approved for execution." },
            checklist: { type: "array", items: { type: "string" }, description: "Acceptance checklist (DoD) item texts." },
            waitingForHuman: { type: "boolean", description: "True to wait for human action." },
            waitingReason: { type: "string", description: "Why human action is needed (never credentials)." },
            execution: { type: "object", additionalProperties: true, description: "Owner execution config (claim|scheduled)." },
            model: { type: "object", additionalProperties: true, description: "Owner-pinned model {provider, model}." },
            permission: { type: "string", description: "Execution permission." },
            isolation: { type: "string", description: "none | worktree." },
            subagent: { type: "string", enum: ["codex", "claude-code"], description: "Owner subagent delegation: codex | claude-code." },
            presetId: { type: "string", description: "Agent preset id." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const task = value.task;
                return [{ type: "text", text: task === undefined ? "创建失败。" : `已创建任务 ${task.id}（${task.status}，v${task.version}）：${task.title}` }];
            },
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                const payload = {
                    title: args.title, workspaceId: args.workspaceId, status: args.status ?? "todo",
                    priority: priorityFromUrgency(String(args.urgency)), description: args.description ?? "", prompt: args.prompt ?? "",
                };
                for (const field of ["blockedBy", "checklist", "waitingForHuman", "waitingReason", "execution", "model", "permission", "isolation", "subagent", "presetId"]) {
                    if (args[field] !== undefined)
                        payload[field] = args[field];
                }
                if (typeof args.title !== "string" || args.title.length === 0)
                    throw new ToolError(ERR.invalidInput, "title is required");
                if (typeof args.workspaceId !== "string" || args.workspaceId.length === 0)
                    throw new ToolError(ERR.invalidInput, "workspaceId is required");
                if (!Object.hasOwn(URGENCY_TO_PRIORITY, args.urgency))
                    throw new ToolError(ERR.invalidInput, "urgency must be urgent | normal | relaxed");
                const result = await service.dispatch("task.create", payload, { actorKind: "agent", sessionId });
                return clean({ task: result.data, revision: result.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // -------------------------------------------------------------- update
    register(defineTool({
        name: toolName("update"),
        description: "Update a task. Requires id and ifVersion (the version you read; a mismatch fails without writing). Editable: title, description, prompt, urgency, blocked, blockedBy, waitingForHuman, waitingReason, permission. model and execution are owner-only and read-only to agents. blocked and waitingForHuman are independent.",
        parameters: {
            id: { type: "string", required: true, description: "Task id." },
            ifVersion: { type: "number", required: true, description: "The task version you read; the write fails on mismatch." },
            title: { type: "string", description: "New title." },
            description: { type: "string", description: "New description." },
            prompt: { type: "string", description: "New execution prompt." },
            urgency: { type: "string", description: "urgent | normal | relaxed." },
            blocked: { type: "boolean", description: "Blocked marker (work cannot continue right now)." },
            blockedBy: { type: "array", items: { type: "string" }, description: "Replace same-project prerequisite task IDs." },
            waitingForHuman: { type: "boolean", description: "True to wait for human action; false to clear the wait. Independent of blocked." },
            waitingReason: { type: "string", description: "Why human action is needed (max 500 chars)." },
            permission: { type: "string", description: "Execution permission: read-only | workspace-write | danger-full-access." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const task = value.task;
                return [{ type: "text", text: task === undefined ? "更新失败。" : `任务 ${task.id} 已更新，当前 v${task.version}。` }];
            },
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                if (args.model !== undefined || args.execution !== undefined) {
                    throw new ToolError(ERR.invalidInput, "model and execution are owner-only configuration and cannot be changed by an agent");
                }
                const patch = {};
                for (const field of ["title", "description", "prompt", "blocked", "blockedBy", "waitingForHuman", "waitingReason", "permission"]) {
                    if (args[field] !== undefined)
                        patch[field] = args[field];
                }
                if (args.urgency !== undefined) {
                    if (!Object.hasOwn(URGENCY_TO_PRIORITY, args.urgency))
                        throw new ToolError(ERR.invalidInput, "urgency must be urgent | normal | relaxed");
                    patch.priority = priorityFromUrgency(args.urgency);
                }
                if (Object.keys(patch).length === 0)
                    throw new ToolError(ERR.invalidInput, "no editable field was provided");
                if (typeof args.ifVersion !== "number")
                    throw new ToolError(ERR.invalidInput, "ifVersion must be a number");
                const result = await service.dispatch("task.update", { id: args.id, ifVersion: args.ifVersion, patch }, { actorKind: "agent", sessionId });
                return clean({ task: result.data, revision: result.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // ---------------------------------------------------------------- move
    register(defineTool({
        name: toolName("move"),
        description: "Move a task to a new status. Requires id, status, ifVersion. todo→in_progress is a claim: the caller's workspace must match the task's and blockedBy prerequisites must be done/archived. Agents can never move a task to done (human acceptance only). Moving out of in_progress releases the claim.",
        parameters: {
            id: { type: "string", required: true, description: "Task id." },
            status: { type: "string", required: true, description: "Target status." },
            ifVersion: { type: "number", required: true, description: "Task version you read; fails on mismatch." },
            archiveSessions: { type: "boolean", description: "Accepted for compatibility; archiving sessions is not part of this milestone." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const task = value.task;
                return [{ type: "text", text: task === undefined ? "移动失败。" : `任务 ${task.id} 已移到 ${task.status}，当前 v${task.version}。` }];
            },
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                if (args.status === "done")
                    throw new ToolError(ERR.forbidden, "done is a human-only acceptance action; move to in_review for review");
                if (!TASK_STATUSES.includes(args.status))
                    throw new ToolError(ERR.invalidInput, `unknown status ${JSON.stringify(args.status)}`);
                const workspaceId = await callerWorkspace(deps, exec);
                const to = args.status;
                const outcome = await service.store.mutateTask(args.id, args.ifVersion, "task.move", (task, ledger) => {
                    holdGuard(task, sessionId);
                    const wasInProgress = task.status === "in_progress";
                    if (to === "in_progress") {
                        if (task.status === "todo") {
                            if (task.blocked)
                                throw new ToolError(ERR.forbidden, "task is blocked");
                            if (workspaceId === undefined || workspaceId !== task.workspaceId) {
                                throw new ToolError(ERR.workspaceMismatch, `task belongs to workspace ${task.workspaceId}; calling session workspace is ${workspaceId ?? "unknown"}`);
                            }
                            const gate = gateBlock(ledger.tasks, task, "agent", ledger.settings);
                            if (!gate.allowed)
                                throw new ToolError(gate.code === "waiting_for_human" ? ERR.forbidden : ERR.dependencyBlocked, gate.reason ?? "gate blocked");
                            claimTask(task, { workspaceId, sessionId, now: nowOf(deps) });
                        }
                        else {
                            transitionTask(task, "in_progress", "agent", nowOf(deps));
                        }
                    }
                    else {
                        transitionTask(task, to, "agent", nowOf(deps));
                        if (wasInProgress) {
                            delete task.claimedBy;
                            delete task.claimedAt;
                        }
                    }
                    task.updatedBy = { kind: "agent", sessionId };
                    return clean(task);
                });
                return clean({ task: outcome.result, revision: outcome.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // --------------------------------------------------------- comment_add
    register(defineTool({
        name: toolName("comment_add"),
        description: "Add a comment to a task. Comments are appended atomically inside the write queue; no pre-read overwrite is possible. Comments are the latest requirements: read the comments tool before acting.",
        parameters: {
            id: { type: "string", required: true, description: "Task id." },
            body: { type: "string", required: true, description: "Comment text (1..4000 chars)." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const v = value;
                return [{ type: "text", text: v.comment === undefined ? "评论失败。" : `评论 ${v.comment.id} 已添加；任务当前 v${v.task?.version ?? "?"}。` }];
            },
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                if (typeof args.body !== "string" || args.body.trim().length === 0 || args.body.length > 4000)
                    throw new ToolError(ERR.invalidInput, "body must be 1..4000 characters");
                const outcome = await service.store.mutate("task.comment_add", (draft) => {
                    const task = draft.tasks.find((candidate) => candidate.id === args.id);
                    if (task === undefined || task.trashedAt !== undefined)
                        throw new ToolError(ERR.notFound, `no task ${args.id}`);
                    const comment = {
                        id: `c_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
                        body: args.body, author: { kind: "agent", sessionId }, createdAt: nowOf(deps), version: task.version,
                    };
                    task.comments.push(comment);
                    task.version += 1;
                    task.updatedAt = nowOf(deps);
                    task.updatedBy = { kind: "agent", sessionId };
                    return clean({ comment, task: { id: task.id, version: task.version } });
                });
                return clean({ ...outcome.result, revision: outcome.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // ------------------------------------------------------------- comments
    register(defineTool({
        name: toolName("comments"),
        description: "List a task's comments, oldest first. Read them before deciding to start work.",
        parameters: { id: { type: "string", required: true, description: "Task id." } },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const comments = value.comments ?? [];
                return [{ type: "text", text: comments.length === 0 ? "这条任务没有评论。" : comments.map((comment) => `${String(comment.id ?? "")} · ${JSON.stringify(comment.body ?? "")}`).join("\n") }];
            },
        },
        async execute(args) {
            try {
                await service.ready();
                const task = service.snapshot().tasks.find((candidate) => candidate.id === args.id);
                if (task === undefined || task.trashedAt !== undefined)
                    throw new ToolError(ERR.notFound, `no task ${args.id}`);
                return clean({ comments: task.comments });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // --------------------------------------------------------------- delete
    register(defineTool({
        name: toolName("delete"),
        description: "Soft-delete a task (sets trashedAt; never removes the record). Requires id and ifVersion. The holder of an in-progress task is checked inside the write queue.",
        parameters: {
            id: { type: "string", required: true, description: "Task id." },
            ifVersion: { type: "number", required: true, description: "Task version you read." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => [{ type: "text", text: `任务 ${value.task?.id ?? "?"} 已标记删除（软删除）。` }],
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                const outcome = await service.store.mutateTask(args.id, args.ifVersion, "task.delete", (task) => {
                    holdGuard(task, sessionId);
                    task.trashedAt = nowOf(deps);
                    task.updatedAt = nowOf(deps);
                    task.version += 1;
                    task.updatedBy = { kind: "agent", sessionId };
                    return clean(task);
                });
                return clean({ task: outcome.result, revision: outcome.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // ------------------------------------------------------------ checklist
    register(defineTool({
        name: toolName("checklist"),
        description: "Manage a task's acceptance checklist (DoD): add item texts, check an item with an evidence note, or uncheck. Checking never completes the task — done stays user-only. Requires ifVersion.",
        parameters: {
            id: { type: "string", required: true, description: "Task id." },
            action: { type: "string", required: true, description: "add | check | uncheck." },
            ifVersion: { type: "number", required: true, description: "Task version you read; fails on mismatch." },
            items: { type: "array", items: { type: "string" }, description: "Item texts to append (action=add; 1..10 per call, 200 chars each)." },
            itemId: { type: "string", description: "Checklist item id (action=check/uncheck)." },
            note: { type: "string", description: "Evidence note recorded with the check (<=400 chars)." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const v = value;
                if (v.task === undefined || v.checklist === undefined)
                    return outputErrorText("清单操作失败。");
                const lines = v.checklist.map((item, index) => `${item.checked === true ? "☑" : "☐"} [${index + 1}] ${String(item.text)}${item.note !== undefined ? `（证据: ${String(item.note)}）` : ""} id=${String(item.id)}`);
                return [{ type: "text", text: `任务 ${v.task.id} 验收清单 ${v.done ?? 0}/${v.total ?? 0} 已完成，当前 v${v.task.version}：\n${lines.join("\n")}` }];
            },
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                const outcome = await service.store.mutateTask(args.id, args.ifVersion, "task.checklist", (task) => {
                    holdGuard(task, sessionId);
                    if (task.status === "archived")
                        throw new ToolError(ERR.invalidTransition, "archived tasks are immutable");
                    const checklist = [...(task.checklist ?? [])];
                    if (args.action === "add") {
                        const texts = args.items ?? [];
                        if (texts.length === 0 || texts.length > 10)
                            throw new ToolError(ERR.invalidInput, "items must carry 1..10 texts per add call");
                        if (checklist.length + texts.length > MAX_CHECKLIST_ITEMS)
                            throw new ToolError(ERR.invalidInput, `checklist may hold at most ${MAX_CHECKLIST_ITEMS} items (currently ${checklist.length})`);
                        for (const text of texts) {
                            if (typeof text !== "string" || text.trim().length === 0 || text.length > 200)
                                throw new ToolError(ERR.invalidInput, "checklist item texts must be 1..200 characters");
                            checklist.push({ id: `ch_${randomUUID().replaceAll("-", "").slice(0, 10)}`, text, checked: false });
                        }
                    }
                    else if (args.action === "check" || args.action === "uncheck") {
                        if (args.itemId === undefined)
                            throw new ToolError(ERR.invalidInput, `itemId is required for ${args.action}`);
                        const item = checklist.find((candidate) => candidate.id === args.itemId);
                        if (item === undefined)
                            throw new ToolError(ERR.notFound, `no checklist item ${args.itemId} (task ${args.id})`);
                        if (args.action === "check") {
                            item.checked = true;
                            item.checkedBy = sessionId;
                            item.checkedAt = nowOf(deps);
                            if (typeof args.note === "string" && args.note.trim().length > 0)
                                item.note = args.note.trim().slice(0, 400);
                        }
                        else {
                            item.checked = false;
                            delete item.checkedBy;
                            delete item.checkedAt;
                            delete item.note;
                        }
                    }
                    else {
                        throw new ToolError(ERR.invalidInput, `action must be add | check | uncheck (got ${JSON.stringify(args.action)})`);
                    }
                    if (checklist.length > 0)
                        task.checklist = checklist;
                    task.version += 1;
                    task.updatedAt = nowOf(deps);
                    task.updatedBy = { kind: "agent", sessionId };
                    return clean({
                        task: { id: task.id, version: task.version }, checklist, revision: undefined,
                        done: checklist.filter((item) => item.checked).length, total: checklist.length,
                    });
                });
                return clean({ ...outcome.result, revision: outcome.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    // ------------------------------------------------------ execution_report
    register(defineTool({
        name: toolName("execution_report"),
        description: "Submit the structured execution report for the task you are executing (summary / changed files / checks / artifacts / risk). Submit BEFORE moving the task to in_review; a later submission overwrites the previous report. If no execution record exists yet, the report is attached to a synthesized succeeded execution while this session holds the task.",
        parameters: {
            taskId: { type: "string", description: "Optional task id when this session holds more than one task." },
            summary: { type: "string", required: true, description: "What was done (1..2000 chars)." },
            changedFiles: { type: "array", items: { type: "string" }, description: "Files you changed (paths, <=50 x 300 chars)." },
            checks: { type: "array", items: { type: "string" }, description: "How the work was verified (<=50 entries)." },
            artifacts: { type: "array", items: { type: "string" }, description: "Artifacts worth reviewing (<=30 entries)." },
            risk: { type: "string", description: "Known remaining risks or follow-ups (<=2000 chars, optional)." },
        },
        output: {
            schema: { type: "json" },
            render: (_args, value) => {
                const v = value;
                if (v.taskId === undefined || v.report === undefined)
                    return outputErrorText("报告提交失败。");
                return [{ type: "text", text: `执行报告已记录到任务 ${v.taskId}（执行 ${v.executionId}）：${String(v.report.summary ?? "").slice(0, 120)}\n接下来：${toolName("move")} 移至待验收 in_review。` }];
            },
        },
        async execute(args, exec) {
            try {
                const { sessionId } = caller(exec);
                const report = normalizeReport(args);
                const targetTaskId = typeof args.taskId === "string" && args.taskId.length > 0 ? args.taskId : undefined;
                let taskId;
                let executionId;
                const outcome = await service.store.mutate("task.execution_report", (draft) => {
                    // Prefer a running execution owned by this session.
                    for (const task of draft.tasks) {
                        if (targetTaskId !== undefined && task.id !== targetTaskId)
                            continue;
                        const execution = task.executions.find((candidate) => candidate?.sessionId === sessionId && candidate?.outcome === "running");
                        if (execution !== undefined) {
                            execution.report = report;
                            task.updatedAt = nowOf(deps);
                            taskId = task.id;
                            executionId = String(execution.id ?? "");
                            return clean({ taskId, executionId, report });
                        }
                    }
                    // A review follow-up can back-submit to this session's latest succeeded execution.
                    for (const task of draft.tasks) {
                        if (targetTaskId !== undefined && task.id !== targetTaskId)
                            continue;
                        if (task.trashedAt !== undefined || task.status === "archived")
                            continue;
                        const list = task.executions;
                        const last = list[list.length - 1];
                        const owned = last !== undefined && last.sessionId === sessionId && last.outcome === "succeeded";
                        const holds = task.claimedBy === sessionId && last !== undefined && last.sessionId === sessionId;
                        if (!owned && !holds)
                            continue;
                        last.report = report;
                        taskId = task.id;
                        executionId = String(last.id ?? "");
                        return clean({ taskId, executionId, report });
                    }
                    // M2 has no execution engine yet: while the caller holds the task, attach the report to a synthesized succeeded run.
                    for (const task of draft.tasks) {
                        if (targetTaskId !== undefined && task.id !== targetTaskId)
                            continue;
                        if (task.trashedAt !== undefined || task.status === "archived" || task.claimedBy !== sessionId)
                            continue;
                        const execution = {
                            id: `e_report_${randomUUID().replaceAll("-", "").slice(0, 10)}`,
                            sessionId, outcome: "succeeded", startedAt: nowOf(deps), endedAt: nowOf(deps), report,
                        };
                        task.executions.push(execution);
                        task.updatedAt = nowOf(deps);
                        taskId = task.id;
                        executionId = execution.id;
                        return clean({ taskId, executionId, report });
                    }
                    throw new ToolError(ERR.forbidden, "no running execution and no task held by your session to report on — claim the task first or report from the owning execution session");
                });
                return clean({ ...outcome.result, revision: outcome.revision });
            }
            catch (error) {
                fail(error);
            }
        },
    }));
    return disposers;
}
function normalizeReport(args) {
    const summary = typeof args.summary === "string" ? args.summary.trim() : "";
    if (summary.length === 0 || summary.length > 2000)
        throw new ToolError(ERR.invalidInput, "summary must be 1..2000 characters");
    const strings = (value, field, maxItems, maxLength) => {
        if (value === undefined)
            return [];
        if (!Array.isArray(value) || value.length > maxItems || value.some((item) => typeof item !== "string" || item.length > maxLength)) {
            throw new ToolError(ERR.invalidInput, `${field} must be at most ${maxItems} strings of <=${maxLength} chars`);
        }
        return value;
    };
    const report = {
        summary,
        changedFiles: strings(args.changedFiles, "changedFiles", 50, 300),
        checks: strings(args.checks, "checks", 50, 2000),
        artifacts: strings(args.artifacts, "artifacts", 30, 500),
    };
    if (typeof args.risk === "string" && args.risk.trim().length > 0) {
        if (args.risk.length > 2000)
            throw new ToolError(ERR.invalidInput, "risk must be <=2000 characters");
        report.risk = args.risk;
    }
    return report;
}
/** Adapt the DSH workspaceRegistry to the narrow tool face (optional/lazy). */
export function workspaceFace(registry) {
    const source = (registry ?? {});
    const view = (ws) => {
        if (ws === undefined || ws === null)
            return undefined;
        const path = workspaceMainDirectory(source, ws);
        return {
            id: String(ws.id),
            ...(path === undefined ? {} : { path }),
            ...(typeof ws.title === "string" ? { title: ws.title } : {}),
        };
    };
    return {
        resolveByPath: async (pathvalue) => {
            if (typeof source.resolveByPath !== "function")
                return undefined;
            try {
                const ws = await source.resolveByPath(pathvalue);
                return ws === undefined || ws === null ? undefined : { id: String(ws.id) };
            }
            catch {
                return undefined;
            }
        },
        get: (id) => {
            if (typeof source.get !== "function")
                return undefined;
            try {
                const ws = source.get(id);
                return view(ws);
            }
            catch {
                return undefined;
            }
        },
        list: () => {
            if (typeof source.list !== "function")
                return [];
            try {
                return source.list().map(view).filter((ws) => ws !== undefined);
            }
            catch {
                return [];
            }
        },
    };
}
//# sourceMappingURL=tools.js.map