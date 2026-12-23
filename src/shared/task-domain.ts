/**
 * Unified task-domain rules (INT-203).
 *
 * These pure helpers are used by every write surface (HTTP/API, tools,
 * observation, execution settlement). They combine dsh-taskboard's state
 * machine with Super Kanban's human-review and locked-field semantics.
 */
import {
  TASK_TRANSITIONS,
  canTransition,
  priorityFromUrgency,
  statusFromSuperKanban,
  type TaskActor,
  type TaskStatus,
  type TaskV3,
} from "./task-v3.js";

import { clonePlain } from "../host/cow-draft.js";

export type ActorKind = TaskActor["kind"];

export type TaskDomainErrorCode =
  | "invalid-transition"
  | "human-only-done"
  | "claim-cross-workspace"
  | "claim-invalid-status"
  | "claim-held"
  | "blocker-self"
  | "blocker-duplicate"
  | "blocker-missing"
  | "blocker-cross-workspace"
  | "blocker-cycle"
  | "invalid-patch";

export class TaskDomainError extends Error {
  readonly code: TaskDomainErrorCode;
  constructor(code: TaskDomainErrorCode, message: string) {
    super(message);
    this.name = "TaskDomainError";
    this.code = code;
  }
}

// Re-export the v3 mapping helpers so domain consumers import one module.
export { TASK_TRANSITIONS, canTransition, priorityFromUrgency, statusFromSuperKanban };

/** Check the state machine and the human-only `done` gate. */
export function assertStatusTransition(from: TaskStatus, to: TaskStatus, actor: ActorKind = "user"): void {
  if (!canTransition(from, to)) {
    throw new TaskDomainError("invalid-transition", `cannot move task from ${from} to ${to}`);
  }
  if (to === "done" && actor !== "user") {
    throw new TaskDomainError("human-only-done", "done is a human-only acceptance status");
  }
}

/**
 * Move a task status in place. Returns false when this is an idempotent
 * same-status request (except that only a human may "set" done).
 */
export function transitionTask(task: TaskV3, to: TaskStatus, actor: ActorKind, now = Date.now()): boolean {
  if (to === "done" && actor !== "user") {
    throw new TaskDomainError("human-only-done", "done is a human-only acceptance status");
  }
  if (task.status === to) return false;
  assertStatusTransition(task.status, to, actor);
  task.status = to;
  task.updatedAt = now;
  task.version += 1;
  if (to === "done") task.completionBasis = "user";
  return true;
}

/**
 * Agent claim boundary: only todo cards in the caller's own workspace can be
 * claimed, and a live claim held by another session is never taken over.
 */
export function claimTask(
  task: TaskV3,
  options: { workspaceId: string; sessionId: string; now?: number },
): TaskV3 {
  if (task.workspaceId !== options.workspaceId) {
    throw new TaskDomainError("claim-cross-workspace", "a task can only be claimed from its own workspace");
  }
  if (task.status !== "todo") {
    throw new TaskDomainError("claim-invalid-status", "only todo tasks can be claimed");
  }
  if (task.claimedBy !== undefined && task.claimedBy !== options.sessionId) {
    throw new TaskDomainError("claim-held", "the task is already claimed by another session");
  }
  if (!options.sessionId) throw new TaskDomainError("invalid-patch", "a claim needs a session id");
  assertStatusTransition(task.status, "in_progress", "agent");
  task.status = "in_progress";
  task.claimedBy = options.sessionId;
  task.claimedAt = options.now ?? Date.now();
  task.updatedAt = task.claimedAt;
  task.version += 1;
  return task;
}

/**
 * Validate a task's blockedBy list: same workspace only, no self/duplicate/
 * missing references and no cycle after the change. Returns a deduplicated
 * copy; files on disk are never touched here.
 */
export function validateBlockedBy(ledger: { tasks: TaskV3[] }, taskId: string, blockedBy: string[]): string[] {
  const task = ledger.tasks.find((candidate) => candidate.id === taskId);
  if (task === undefined) throw new TaskDomainError("blocker-missing", `task ${taskId} not found`);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const blockerId of blockedBy) {
    if (typeof blockerId !== "string" || blockerId.length === 0) {
      throw new TaskDomainError("blocker-missing", "blockedBy contains an empty task id");
    }
    if (blockerId === taskId) throw new TaskDomainError("blocker-self", "a task cannot block itself");
    if (seen.has(blockerId)) throw new TaskDomainError("blocker-duplicate", `duplicate blockedBy: ${blockerId}`);
    seen.add(blockerId);
    const blocker = ledger.tasks.find((candidate) => candidate.id === blockerId);
    if (blocker === undefined) throw new TaskDomainError("blocker-missing", `blocker ${blockerId} not found`);
    if (blocker.workspaceId !== task.workspaceId) {
      throw new TaskDomainError("blocker-cross-workspace", `blocker ${blockerId} is in another workspace`);
    }
    out.push(blockerId);
  }
  // Walk the proposed graph; reaching taskId means adding these blockers
  // would introduce a cycle.
  const byId = new Map(ledger.tasks.map((candidate) => [candidate.id, candidate]));
  const visiting = new Set<string>();
  const visit = (id: string): boolean => {
    if (id === taskId) return true;
    if (visiting.has(id)) return false;
    visiting.add(id);
    const node = byId.get(id);
    const edges = node === undefined ? [] : (node.blockedBy ?? []);
    for (const next of edges) if (visit(next)) return true;
    visiting.delete(id);
    return false;
  };
  for (const blockerId of out) if (visit(blockerId)) {
    throw new TaskDomainError("blocker-cycle", `blockedBy would create a cycle through ${blockerId}`);
  }
  return out;
}

/**
 * `waitingForHuman` and `blocked` are independent markers. Clearing one must
 * never silently clear the other.
 */
export function setWaitingForHuman(task: TaskV3, waiting: boolean, reason?: string, now = Date.now()): void {
  task.waitingForHuman = waiting;
  if (waiting) {
    task.waitingReason = reason ?? "";
  } else {
    delete task.waitingReason;
  }
  task.updatedAt = now;
  task.version += 1;
}

/** Fields an agent/observation must never overwrite when the owner locked them. */
export function isFieldLocked(task: Pick<TaskV3, "lockedFields">, field: string): boolean {
  return task.lockedFields.includes(field);
}

export interface AgentProposalResult {
  task: TaskV3;
  skippedLocked: string[];
  /** The proposal asked for `done`; it became `in_review` instead. */
  downgradedDone: boolean;
}

/**
 * Apply an agent/rule/scanner patch to a task.
 *
 * - locked fields (including `status`) are skipped and returned;
 * - an agent may never set `done`: it becomes `in_review`, `completionBasis`
 *   is recorded as a suggestion and `review.requiresHuman` is set;
 * - immutable identity fields cannot be patched.
 */
export function applyAgentProposal(
  task: TaskV3,
  patch: Record<string, unknown>,
  options: { actor?: ActorKind; now?: number } = {},
): AgentProposalResult {
  const actor = options.actor ?? "agent";
  const next = clonePlain(task);
  const skippedLocked: string[] = [];
  const immutable = new Set(["id", "schemaVersion", "version", "createdAt", "lockedFields"]);
  let downgradedDone = false;
  let applied = false;
  let statusPatch: unknown;
  for (const [field, value] of Object.entries(patch)) {
    if (immutable.has(field)) continue;
    if (isFieldLocked(task, field)) { skippedLocked.push(field); continue; }
    if (field === "status") { statusPatch = value; continue; }
    (next as unknown as Record<string, unknown>)[field] = clonePlain(value);
    applied = true;
  }
  if (statusPatch !== undefined) {
    if (typeof statusPatch !== "string" || !(statusPatch in TASK_TRANSITIONS)) {
      throw new TaskDomainError("invalid-patch", `unknown status ${String(statusPatch)}`);
    }
    let target = statusPatch as TaskStatus;
    if (target === "done" && actor !== "user") {
      target = "in_review";
      downgradedDone = true;
      next.completionBasis = "ai-suggestion";
      next.review = { ...(next.review ?? {}), requiresHuman: true, proposedStatus: "done" };
      applied = true;
    }
    if (target !== next.status) {
      assertStatusTransition(next.status, target, actor);
      next.status = target;
      applied = true;
    }
  }
  if (applied) {
    next.updatedAt = options.now ?? Date.now();
    next.version = task.version + 1;
  }
  return { task: next, skippedLocked, downgradedDone };
}

/** Reapply locked fields after a scan/settlement produced a candidate object. */
export function preserveLockedFields(before: TaskV3, candidate: TaskV3): TaskV3 {
  const next = clonePlain(candidate);
  for (const field of before.lockedFields) {
    if (field === "id" || field === "schemaVersion" || field === "lockedFields") continue;
    if (field in before) (next as unknown as Record<string, unknown>)[field] = clonePlain((before as unknown as Record<string, unknown>)[field]);
  }
  return next;
}
