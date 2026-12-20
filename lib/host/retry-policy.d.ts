import type { TaskV3 } from "../shared/task-v3.js";
export type ErrorCategory = "transient" | "context" | "infrastructure" | "config_permission" | "user_cancel" | "no_progress" | "unknown";
export interface RetryPolicy {
    maxTransientRetries: number;
    backoffMs: number[];
    jitterRatio: number;
    maxAutoContinuations: number;
    noProgressLimit: number;
}
export declare const DEFAULT_RETRY_POLICY: RetryPolicy;
export interface RetryBudgets {
    transientRetries: number;
    continuationRound: number;
    noProgressStreak: number;
}
export type RetryAction = "retry_transient" | "continue" | "wait_human" | "stop";
export interface RetryDecision {
    category: ErrorCategory;
    action: RetryAction;
    delayMs?: number;
    nextRetryAt?: number;
    waitingForHuman?: boolean;
    waitingReason?: string;
    suggestion?: string;
}
export declare function classifyError(input: unknown): ErrorCategory;
export declare function readRetryBudgets(task: TaskV3): RetryBudgets;
export declare function planRetry(task: TaskV3, error: unknown, options?: {
    policy?: Partial<RetryPolicy>;
    now?: number;
    random?: () => number;
}): RetryDecision;
/** Apply a decision to a ledger draft, persisting budgets and an audit trail. */
export declare function applyRetryDecision(task: any, decision: RetryDecision, now: number, error?: unknown): void;
/** "继续并重置预算": explicit human action; clears counters, waitingForHuman and nextRetryAt. */
export declare function resetRetryBudget(task: any, now: number): void;
