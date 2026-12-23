const GATES = ["agent", "manual", "scheduled", "review"];
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
export function gateSettings(settings) {
    const raw = isRecord(settings) ? settings : {};
    const gatesRaw = isRecord(raw.dependencyGates) ? raw.dependencyGates : {};
    const gates = Object.fromEntries(GATES.map((gate) => [gate, gatesRaw[gate] !== false]));
    return {
        enabled: raw.dependenciesEnabled !== false,
        gates,
        gateOn: raw.dependencyGateOn === "done" ? "done" : "in_review",
    };
}
export function gateEnabled(settings, gate) {
    const normalized = gateSettings(settings);
    return normalized.enabled && normalized.gates[gate];
}
function archivedAccepted(task) {
    return task.status === "archived" && (task.completionBasis === "user" || task.archivedFromStatus === "done");
}
export function prerequisiteSatisfied(prerequisite, task, gateOn) {
    if (prerequisite === undefined || prerequisite.trashedAt !== undefined || prerequisite.workspaceId !== task.workspaceId)
        return false;
    if (prerequisite.status === "done")
        return true;
    if (gateOn === "in_review" && prerequisite.status === "in_review")
        return true;
    return archivedAccepted(prerequisite);
}
export function dependencyState(tasks, task, options = {}) {
    if (!task.blockedBy?.length)
        return [];
    return indexedDependencyState(new Map(tasks.map((candidate) => [candidate.id, candidate])), task, options.gateOn ?? "in_review");
}
function indexedDependencyState(byId, task, gateOn) {
    return (task.blockedBy ?? []).map((id) => {
        const prerequisite = byId.get(id);
        return {
            id, title: prerequisite?.title ?? id, status: prerequisite?.status ?? "missing",
            satisfied: prerequisiteSatisfied(prerequisite, task, gateOn),
        };
    });
}
export function dependencyError(tasks, task, options = {}) {
    const waiting = dependencyState(tasks, task, options).filter((entry) => !entry.satisfied);
    if (waiting.length === 0)
        return undefined;
    return `dependency_blocked: ${waiting.map((entry) => `${entry.title} (${entry.id}, ${entry.status})`).join(", ")}`;
}
/** Evaluate one of the four gates, including independent waitingForHuman. */
export function gateBlock(tasks, task, gate, settings) {
    const normalized = gateSettings(settings);
    if (task.waitingForHuman === true && gate !== "manual") {
        return { allowed: false, code: "waiting_for_human", reason: `waiting_for_human: ${task.waitingReason || "human action is required"}` };
    }
    if (normalized.enabled && normalized.gates[gate]) {
        const waiting = dependencyState(tasks, task, { gateOn: normalized.gateOn }).filter((entry) => !entry.satisfied);
        if (waiting.length > 0) {
            return {
                allowed: false, code: "dependency_blocked",
                reason: `dependency_blocked: ${waiting.map((entry) => `${entry.title} (${entry.id}, ${entry.status})`).join(", ")}`,
                waiting,
            };
        }
    }
    return { allowed: true };
}
/** The "待我处理" set: waitingForHuman only; never derived from blocked. */
export function waitingForHumanTasks(tasks) {
    return tasks.filter((task) => task.trashedAt === undefined && task.waitingForHuman === true);
}
/** Task IDs blocked by an unmet prerequisite (for a dashboard reason view). */
export function blockedByDependency(tasks, settings) {
    const normalized = gateSettings(settings);
    if (!normalized.enabled)
        return [];
    const candidates = [];
    for (const task of tasks) {
        if (!task.blockedBy?.length || task.trashedAt !== undefined)
            continue;
        if (task.status === "done" || task.status === "canceled" || task.status === "archived")
            continue;
        const gate = task.execution?.mode === "scheduled" ? "scheduled" : task.status === "in_review" ? "review" : "manual";
        if (!normalized.gates[gate])
            continue;
        candidates.push(task);
    }
    if (candidates.length === 0)
        return [];
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const out = [];
    for (const task of candidates) {
        const waiting = indexedDependencyState(byId, task, normalized.gateOn).filter((entry) => !entry.satisfied);
        if (waiting.length > 0)
            out.push({ taskId: task.id, waiting });
    }
    return out;
}
//# sourceMappingURL=gates.js.map