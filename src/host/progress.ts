import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { TaskV3 } from "../shared/task-v3.js";
import { gateBlock } from "../shared/gates.js";
import { compareTaskLaneOrder, readTaskSort, sortTasksForLane, type TaskSortBy } from "../shared/task-order.js";
import { readExecutionGroups, type GroupPolicy } from "./execution-group.js";

export const MAX_PROGRESS_RECOVERIES = 3;

export function progressPolicy(ledger: TaskLedgerV3, workspaceId: string): GroupPolicy | undefined {
  const policies = ledger.settings?.progressPolicies;
  if (!policies || typeof policies !== "object" || !Object.hasOwn(policies, workspaceId)) return undefined;
  const policy = (policies as Record<string, unknown>)[workspaceId];
  return policy === "serial" || policy === "parallel" ? policy : undefined;
}

/** A failed run waiting for (or being handed off to) its scheduled retry still owns the workspace slot. */
export function hasPendingRetry(task: TaskV3): boolean {
  if (task.status !== "in_progress" || task.trashedAt !== undefined || task.waitingForHuman) return false;
  const last = task.executions.at(-1);
  return typeof last?.nextRetryAt === "number"
    || (last?.outcome === "failed" && !!last?.retryAction)
    || (last?.outcome === "queued" && (!!last?.retryFrom || Number(last?.continuationRound) > 0));
}

/** Network connectivity failures pause automatic progress in the workspace until a retry can run. */
export function hasPendingNetworkRetry(task: TaskV3): boolean {
  if (task.status !== "in_progress" || task.trashedAt !== undefined || task.waitingForHuman) return false;
  const last = task.executions.at(-1);
  if (!last) return false;
  if (last.outcome === "failed") return hasPendingRetry(task) && last.errorCategory === "network";
  if ((last.outcome === "queued" || last.outcome === "running") && typeof last.retryFrom === "string") {
    return task.executions.find((run) => run.id === last.retryFrom)?.errorCategory === "network";
  }
  return false;
}

export function workspaceWaitingForNetwork(ledger: TaskLedgerV3, workspaceId: string): boolean {
  return ledger.tasks.some((row) => row.workspaceId === workspaceId && hasPendingNetworkRetry(row));
}

/** A completed, failed or explicitly stopped card is not an invitation to run it again. */
export function progressCandidate(ledger: TaskLedgerV3, task: TaskV3): boolean {
  if (task.status !== "in_progress" || task.trashedAt !== undefined || task.blocked || task.claimedBy
    || task.waitingForHuman || task.execution?.mode === "scheduled" || task.lockedFields.includes("status")) return false;
  const last = task.executions.at(-1);
  // Observations describe work in another session, not a request to create another one.
  if (!last && (task.origin !== "manual" || task.updatedBy?.kind === "agent")) return false;
  if (last && (last.outcome !== "interrupted" || typeof last.nextRetryAt === "number"
    || Number(last.recoveryCount ?? 0) >= MAX_PROGRESS_RECOVERIES)) return false;
  if (task.executions.some((run) => run.outcome === "running" || run.outcome === "queued")) return false;
  if (last?.groupId) {
    const group = readExecutionGroups(ledger).find((row) => row.id === last.groupId);
    if (!group || group.startedAt === undefined || group.paused || group.cancelledAt !== undefined
      || group.finishedAt !== undefined || !group.taskIds.includes(task.id)) return false;
  }
  return gateBlock(ledger.tasks, task, "manual", ledger.settings).allowed;
}

export function progressCandidates(ledger: TaskLedgerV3, workspaceId?: string, sortBy?: TaskSortBy): TaskV3[] {
  const order = sortBy ?? readTaskSort(ledger);
  return ledger.tasks.filter((task) =>
    (workspaceId === undefined ? !!progressPolicy(ledger, task.workspaceId) : task.workspaceId === workspaceId)
    && progressCandidate(ledger, task))
    .sort((a, b) => compareTaskLaneOrder(a, b, order));
}

export function progressPreview(ledger: TaskLedgerV3, workspaceId: string, sortBy?: TaskSortBy): TaskV3[] {
  const order = sortBy ?? readTaskSort(ledger);
  const queued = ledger.tasks.filter((task) => {
    if (task.workspaceId !== workspaceId) return false;
    const last = task.executions.at(-1);
    return last?.progress === true && last.outcome === "queued";
  });
  return [...queued, ...progressCandidates(ledger, workspaceId, order)]
    .sort((a, b) => compareTaskLaneOrder(a, b, order));
}

/** A serial card holds the lane only while it is active or awaiting its own retry. */
function blocksSerialLane(ledger: TaskLedgerV3, row: TaskV3): boolean {
  if (row.waitingForHuman) return false;
  const last = row.executions.at(-1);
  if (!last) return progressCandidate(ledger, row);
  if (last.outcome === "succeeded" || last.outcome === "canceled") return false;
  if (last.outcome === "failed") return hasPendingRetry(row);
  if (last.outcome === "interrupted") return typeof last.nextRetryAt === "number" || progressCandidate(ledger, row);
  if (last.outcome === "queued" || last.outcome === "running") {
    return last.progress === true || row.executions.some((run) => run.progress === true) || hasPendingRetry(row);
  }
  return false;
}

/** Serial dispatch may never overtake an earlier active/pending card in the same lane. */
export function serialLaneBlocker(ledger: TaskLedgerV3, task: TaskV3): TaskV3 | undefined {
  if (progressPolicy(ledger, task.workspaceId) !== "serial") return undefined;
  const lane = sortTasksForLane(
    ledger.tasks.filter((row) => row.workspaceId === task.workspaceId
      && row.status === "in_progress" && row.trashedAt === undefined),
    readTaskSort(ledger),
  );
  const index = lane.findIndex((row) => row.id === task.id);
  if (index <= 0) return undefined;
  return lane.slice(0, index).find((row) => row.id !== task.id && blocksSerialLane(ledger, row));
}

/** Never clear a human hold, even on a machine restart. */
export function markInterruption(ledger: TaskLedgerV3, task: TaskV3, defer = false): void {
  if (task.waitingForHuman || task.lockedFields.includes("waitingForHuman")) return;
  const exhausted = Number(task.executions.at(-1)?.recoveryCount ?? 0) >= MAX_PROGRESS_RECOVERIES;
  if (!defer && !exhausted && task.status === "in_progress" && task.execution?.mode !== "scheduled"
    && progressPolicy(ledger, task.workspaceId)) return;
  task.waitingForHuman = true;
  task.waitingReason = exhausted ? "中断后已自动恢复 3 次，请检查会话后手动继续。"
    : "执行会话中断，请核对原会话后重试或继续。";
}

/** Count starting sessions too: the backend may not yet have published its session ID. */
export function progressSlotAvailable(ledger: TaskLedgerV3, task: TaskV3, occupied: TaskV3[]): boolean {
  const policy = progressPolicy(ledger, task.workspaceId);
  if (!policy) return false;
  if (policy === "serial" && serialLaneBlocker(ledger, task)) return false;
  const last = task.executions.at(-1);
  const scheduledRetry = last?.outcome === "queued" && typeof last?.retryFrom === "string";
  if (workspaceWaitingForNetwork(ledger, task.workspaceId) && !scheduledRetry) return false;
  return !occupied.some((other) => {
    if (other.workspaceId !== task.workspaceId) return false;
    if (policy === "serial") return true;
    if (other.claimedBy && !other.executions.some((run) => run.outcome === "running")) return true;
    if (task.isolation === "worktree" || other.isolation === "worktree") return false;
    return task.permission !== "read-only" || other.permission !== "read-only";
  });
}
