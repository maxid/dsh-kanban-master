/**
 * Unified task-domain rules (INT-203).
 *
 * These pure helpers are used by every write surface (HTTP/API, tools,
 * observation, execution settlement). They combine dsh-taskboard's state
 * machine with Super Kanban's human-review and locked-field semantics.
 */
import { TASK_TRANSITIONS, canTransition, priorityFromUrgency, statusFromSuperKanban, type TaskActor, type TaskStatus, type TaskV3 } from "./task-v3.js";
export type ActorKind = TaskActor["kind"];
export type TaskDomainErrorCode = "invalid-transition" | "human-only-done" | "claim-cross-workspace" | "claim-invalid-status" | "claim-held" | "blocker-self" | "blocker-duplicate" | "blocker-missing" | "blocker-cross-workspace" | "blocker-cycle" | "invalid-patch";
export declare class TaskDomainError extends Error {
    readonly code: TaskDomainErrorCode;
    constructor(code: TaskDomainErrorCode, message: string);
}
export { TASK_TRANSITIONS, canTransition, priorityFromUrgency, statusFromSuperKanban };
/** Check the state machine and the human-only `done` gate. */
export declare function assertStatusTransition(from: TaskStatus, to: TaskStatus, actor?: ActorKind): void;
/**
 * Move a task status in place. Returns false when this is an idempotent
 * same-status request (except that only a human may "set" done).
 */
export declare function transitionTask(task: TaskV3, to: TaskStatus, actor: ActorKind, now?: number): boolean;
/**
 * Agent claim boundary: only todo cards in the caller's own workspace can be
 * claimed, and a live claim held by another session is never taken over.
 */
export declare function claimTask(task: TaskV3, options: {
    workspaceId: string;
    sessionId: string;
    now?: number;
}): TaskV3;
/**
 * Validate a task's blockedBy list: same workspace only, no self/duplicate/
 * missing references and no cycle after the change. Returns a deduplicated
 * copy; files on disk are never touched here.
 */
export declare function validateBlockedBy(ledger: {
    tasks: TaskV3[];
}, taskId: string, blockedBy: string[]): string[];
/**
 * `waitingForHuman` and `blocked` are independent markers. Clearing one must
 * never silently clear the other.
 */
export declare function setWaitingForHuman(task: TaskV3, waiting: boolean, reason?: string, now?: number): void;
/** Fields an agent/observation must never overwrite when the owner locked them. */
export declare function isFieldLocked(task: Pick<TaskV3, "lockedFields">, field: string): boolean;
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
export declare function applyAgentProposal(task: TaskV3, patch: Record<string, unknown>, options?: {
    actor?: ActorKind;
    now?: number;
}): AgentProposalResult;
/** Reapply locked fields after a scan/settlement produced a candidate object. */
export declare function preserveLockedFields(before: TaskV3, candidate: TaskV3): TaskV3;
