import { gateSettings, prerequisiteSatisfied } from "../shared/gates.js";
import { compareTaskLaneOrder, readTaskSort } from "../shared/task-order.js";
import { readExecutionGroups } from "./execution-group.js";
export function eligibleForGroup(task) {
    return task.status === "todo" && task.trashedAt === undefined && !task.blocked && !task.waitingForHuman
        && !task.claimedBy && task.execution?.mode !== "scheduled"
        && !task.executions.some((run) => run.outcome === "running" || run.outcome === "queued")
        && typeof task.executions.at(-1)?.nextRetryAt !== "number";
}
/** Imported or restored snapshots are data, not a request to resume a batch. */
export function pauseRestoredWork(ledger) {
    if (ledger.settings)
        delete ledger.settings.progressPolicies;
    for (const group of readExecutionGroups(ledger)) {
        if (group.startedAt !== undefined && group.finishedAt === undefined && group.cancelledAt === undefined)
            group.paused = true;
    }
    for (const task of ledger.tasks) {
        if (task.status === "in_progress" && !task.waitingForHuman) {
            task.waitingForHuman = true;
            task.waitingReason = "台账已恢复，请核对后手动继续。";
        }
        if (task.execution?.mode === "scheduled") {
            delete task.execution.dispatchingRunAt;
            delete task.execution.queuedAt;
            if (task.status === "todo" && !task.waitingForHuman) {
                task.waitingForHuman = true;
                task.waitingReason = "台账已恢复，请核对定时配置后解除待人工状态。";
            }
        }
        for (const run of task.executions) {
            const pendingRetry = typeof run.nextRetryAt === "number" && run === task.executions.at(-1);
            delete run.nextRetryAt;
            if (run.outcome !== "queued" && run.outcome !== "running" && !pendingRetry)
                continue;
            run.outcome = "interrupted";
            delete run.lease;
            delete task.claimedBy;
            delete task.claimedAt;
            task.waitingForHuman = true;
            task.waitingReason = "台账已恢复，请核对原会话后手动重试。";
        }
    }
}
/** Freeze the same dependency-first order for preview and dispatch. Never pull in work outside the workspace. */
export function groupCandidates(ledger, workspaceId, sortBy) {
    const reserved = new Set(readExecutionGroups(ledger)
        .filter((group) => group.startedAt !== undefined && group.finishedAt === undefined && group.cancelledAt === undefined)
        .flatMap((group) => group.taskIds));
    const tasks = new Map(ledger.tasks.filter((task) => task.workspaceId === workspaceId).map((task) => [task.id, task]));
    const order = sortBy ?? readTaskSort(ledger);
    const gate = gateSettings(ledger.settings).gateOn;
    const included = new Set();
    const visited = new Set();
    const ordered = [];
    const visit = (task) => {
        if (visited.has(task.id))
            return included.has(task.id);
        visited.add(task.id);
        if (reserved.has(task.id) || !eligibleForGroup(task))
            return false;
        for (const id of task.blockedBy ?? []) {
            const parent = tasks.get(id);
            if (!parent || (!prerequisiteSatisfied(parent, task, gate) && !visit(parent)))
                return false;
        }
        ordered.push(task);
        included.add(task.id);
        return true;
    };
    for (const task of [...tasks.values()].sort((a, b) => compareTaskLaneOrder(a, b, order)))
        visit(task);
    return ordered;
}
//# sourceMappingURL=group-selection.js.map