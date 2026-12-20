/**
 * Legacy task → Task v3 mapping (INT-202, based on the INT-002 golden).
 *
 * These are the same transformations that fixed the INT-003 golden fixtures.
 * Unknown legacy fields are kept in `legacy.unmapped` instead of being
 * silently dropped, and are listed again in the migration report.
 */
import { TASK_SCHEMA_VERSION, isBlockedFromSuperKanban, priorityFromUrgency, statusFromSuperKanban, } from "./task-v3.js";
const SK_KNOWN = new Set([
    "id", "title", "description", "prompt", "workspaceId", "workspaceTitle",
    "workspacePath", "status", "archived", "blocked", "priority", "tags",
    "origin", "projectId", "goal", "progress", "acceptanceCriteria",
    "subtasks", "evidence", "keyFacts", "issues", "nextSteps", "artifacts",
    "milestones", "sessions", "primarySessionId", "sessionContext", "ai",
    "attention", "review", "completionBasis", "lockedFields", "history",
    "notes", "dueDate", "relations", "resolvedIssues", "lastActivityAt",
    "creationSource", "createdAt", "updatedAt", "createdBy", "updatedBy",
    "legacyRefs",
]);
const TB_KNOWN = new Set([
    "id", "title", "description", "prompt", "workspaceId", "status", "blocked",
    "blockedBy", "waitingForHuman", "waitingReason", "urgency", "priority",
    "execution", "model", "isolation", "presetId", "permission", "checklist",
    "branch", "branches", "claimedBy", "claimedAt", "executions",
    "executionsPruned", "spawnedFrom", "trashedAt", "external", "jira",
    "jiraAcceptance", "comments", "createdBy", "updatedBy", "version",
    "createdAt", "updatedAt", "legacy", "legacyRefs",
]);
function epochMs(value) {
    if (typeof value === "number")
        return value;
    if (typeof value === "string") {
        const parsed = Date.parse(value);
        if (!Number.isNaN(parsed))
            return parsed;
    }
    return 0;
}
function unmappedKeys(raw, known) {
    return Object.keys(raw).filter((key) => !known.has(key));
}
/** Map one Super Kanban task (state.json v2) to Task v3. */
export function migrateSuperKanbanTask(raw) {
    const oldStatus = typeof raw.status === "string" ? raw.status : "backlog";
    const archived = raw.archived === true;
    const mappedBeforeArchive = statusFromSuperKanban(oldStatus, {
        archived: false,
        completionBasis: raw.completionBasis ?? null,
    });
    const origin = raw.origin === "manual" ? "manual" : "session";
    const out = {
        schemaVersion: TASK_SCHEMA_VERSION,
        id: raw.id,
        title: raw.title ?? "",
        description: raw.description ?? "",
        prompt: raw.prompt ?? "",
        workspaceId: raw.workspaceId ?? "",
        status: archived ? "archived" : mappedBeforeArchive,
        blocked: isBlockedFromSuperKanban(oldStatus) || raw.blocked === true,
        priority: raw.priority ?? "P2",
        tags: raw.tags ?? [],
        origin,
        lockedFields: raw.lockedFields ?? [],
        comments: raw.comments ?? [],
        executions: raw.executions ?? [],
        version: raw.version ?? 1,
        createdAt: epochMs(raw.createdAt),
        updatedAt: epochMs(raw.updatedAt),
        createdBy: raw.createdBy ?? { kind: "system" },
        updatedBy: raw.updatedBy ?? { kind: "system" },
        legacyRefs: [
            {
                system: "super-kanban",
                id: raw.id,
                kind: "task",
                status: oldStatus,
                priority: raw.priority,
            },
            ...(raw.legacyRefs ?? []),
        ],
        legacy: {
            superKanbanOrigin: raw.origin,
            superKanbanStatus: raw.status,
        },
    };
    if (archived)
        out.archivedFromStatus = mappedBeforeArchive;
    if (raw.origin === "auto+edited")
        out.originEdited = true;
    const optional = [
        "workspaceTitle", "workspacePath", "projectId", "goal", "progress",
        "acceptanceCriteria", "subtasks", "evidence", "keyFacts", "issues",
        "nextSteps", "artifacts", "milestones", "sessions", "primarySessionId",
        "sessionContext", "ai", "attention", "review", "completionBasis",
        "history", "notes", "dueDate", "relations", "resolvedIssues",
        "lastActivityAt", "creationSource",
    ];
    for (const key of optional) {
        if (raw[key] !== undefined)
            out[key] = raw[key];
    }
    const unmapped = unmappedKeys(raw, SK_KNOWN);
    if (unmapped.length > 0)
        out.legacy.unmapped = Object.fromEntries(unmapped.map((key) => [key, raw[key]]));
    return out;
}
/** Map one dsh-taskboard TaskRecord to Task v3. */
export function migrateTaskboardTask(raw) {
    const urgency = typeof raw.urgency === "string" ? raw.urgency : "normal";
    let origin = "manual";
    if (raw.external !== undefined)
        origin = "external";
    else if (raw.spawnedFrom !== undefined)
        origin = "periodic";
    else if (raw.createdBy?.kind === "agent")
        origin = "agent";
    const out = {
        schemaVersion: TASK_SCHEMA_VERSION,
        id: raw.id,
        title: raw.title ?? "",
        description: raw.description ?? "",
        prompt: raw.prompt ?? "",
        workspaceId: raw.workspaceId ?? "",
        status: raw.status,
        blocked: raw.blocked === true,
        priority: priorityFromUrgency(urgency),
        tags: [],
        origin,
        progress: null,
        creationSource: "taskboard",
        lockedFields: [],
        comments: raw.comments ?? [],
        executions: raw.executions ?? [],
        version: raw.version ?? 1,
        createdAt: raw.createdAt ?? 0,
        updatedAt: raw.updatedAt ?? 0,
        createdBy: raw.createdBy ?? { kind: "system" },
        updatedBy: raw.updatedBy ?? { kind: "system" },
        legacyRefs: [
            {
                system: "dsh-taskboard",
                id: raw.id,
                kind: "task",
                status: String(raw.status),
                urgency,
                version: raw.version ?? 1,
            },
        ],
        legacy: { urgency },
    };
    const optional = [
        "blockedBy", "waitingForHuman", "waitingReason", "execution", "model",
        "isolation", "presetId", "permission", "checklist", "branch", "branches",
        "claimedBy", "claimedAt", "executionsPruned", "spawnedFrom", "trashedAt",
        "external", "jira", "jiraAcceptance",
    ];
    for (const key of optional) {
        if (raw[key] !== undefined)
            out[key] = raw[key];
    }
    const unmapped = unmappedKeys(raw, TB_KNOWN);
    if (unmapped.length > 0) {
        out.legacy.unmapped = { ...(out.legacy.unmapped ?? {}), ...Object.fromEntries(unmapped.map((key) => [key, raw[key]])) };
    }
    return out;
}
//# sourceMappingURL=legacy-migration.js.map