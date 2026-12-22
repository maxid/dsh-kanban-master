/**
 * dsh-kanban-master — unified Task v3 model (INT-002).
 *
 * The normative machine-readable shape lives in
 * `schema/task-v3.schema.json`; this module provides the TypeScript view and
 * the small pure helpers shared by the host and migration code.
 */
/** Version marker stored on every unified task. */
export const TASK_SCHEMA_VERSION = 3;
/** Lifecycle states. `blocked` is a marker, never a status. */
export const TASK_STATUSES = [
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "done",
    "canceled",
    "archived",
];
/** The five board columns. */
export const MAIN_TASK_STATUSES = [
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "done",
];
/** States shown beside the main board (archived/canceled). */
export const SECONDARY_TASK_STATUSES = ["canceled", "archived"];
export const TASK_PRIORITIES = ["P0", "P1", "P2", "P3"];
export const TASK_ORIGINS = ["manual", "session", "agent", "external", "periodic", "imported"];
export const TASK_PERMISSIONS = ["read-only", "workspace-write", "danger-full-access"];
export const TASK_ISOLATIONS = ["none", "worktree"];
/** DSH one-shot subagent providers a task can delegate its work to. */
export const TASK_SUBAGENTS = ["codex", "claude-code"];
export const TASK_SUBAGENT_LABELS = {
    codex: "Codex",
    "claude-code": "Claude Code",
};
/** Flat tool names registered by the DSH subagent bundles. */
export const TASK_SUBAGENT_TOOLS = {
    codex: "subagent_codex",
    "claude-code": "subagent_claude_code",
};
export function normalizeTaskSubagent(value) {
    return typeof value === "string" && TASK_SUBAGENTS.includes(value)
        ? value : undefined;
}
/** Legal status moves, carried over from dsh-taskboard's state machine. */
export const TASK_TRANSITIONS = {
    backlog: ["todo", "canceled"],
    todo: ["in_progress", "backlog", "canceled"],
    in_progress: ["in_review", "todo", "canceled"],
    in_review: ["in_progress", "todo", "done", "canceled", "archived"],
    done: ["archived", "todo"],
    canceled: ["archived", "todo"],
    archived: [],
};
/** True when moving between the two statuses is allowed. */
export function canTransition(from, to) {
    return TASK_TRANSITIONS[from].includes(to);
}
/**
 * The human-only acceptance gate. `done` is set only by an explicit user
 * action; agent tools, schedulers and AI analysis must never write it.
 */
export const HUMAN_ONLY_STATUSES = ["done"];
/** Whether an agent-facing command may move a task into `to`. */
export function agentMaySetStatus(to) {
    return !HUMAN_ONLY_STATUSES.includes(to);
}
export const URGENCY_TO_PRIORITY = {
    urgent: "P0",
    normal: "P1",
    relaxed: "P3",
};
/** Map old dsh-taskboard urgency to the unified priority. */
export function priorityFromUrgency(urgency) {
    return URGENCY_TO_PRIORITY[urgency] ?? "P2";
}
/**
 * Super Kanban's four-state model → unified status.
 * `blocked` is its own status there; it becomes `in_progress + blocked: true`.
 * A Super Kanban `done` only becomes `done` when the user accepted it; all
 * other "AI says done" cases become `in_review` (waiting for a human).
 */
export function statusFromSuperKanban(status, options = {}) {
    if (options.archived === true)
        return "archived";
    switch (status) {
        case "backlog":
            return "backlog";
        case "in_progress":
            return "in_progress";
        case "blocked":
            return "in_progress";
        case "done":
            return options.completionBasis === "user" ? "done" : "in_review";
        default:
            return "backlog";
    }
}
/** Whether the old Super Kanban row should become a blocked marker. */
export function isBlockedFromSuperKanban(status) {
    return status === "blocked";
}
/** `ifVersion` semantics: an update is accepted only with the exact version read. */
export function versionMatches(currentVersion, ifVersion) {
    return Number.isInteger(currentVersion) && ifVersion === currentVersion;
}
/** A partially configured route must not hide a usable default. */
export function normalizeTaskModel(value) {
    const provider = typeof value?.provider === "string" ? value.provider.trim() : "";
    const model = typeof value?.model === "string" ? value.model.trim() : "";
    if (!provider || !model)
        return undefined;
    const reasoningEffort = typeof value?.reasoningEffort === "string" ? value.reasoningEffort.trim() : "";
    return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) };
}
//# sourceMappingURL=task-v3.js.map