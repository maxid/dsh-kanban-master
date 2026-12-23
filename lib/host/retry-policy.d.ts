import type { TaskV3 } from "../shared/task-v3.js";
export type ErrorCategory = "transient" | "network" | "context" | "infrastructure" | "config_permission" | "user_cancel" | "no_progress" | "unknown";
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
    networkRetries: number;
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
export declare const MISSING_MODEL_MESSAGE = "\u672A\u83B7\u53D6\u5230 DSH \u9ED8\u8BA4\u6A21\u578B\u3002\u8BF7\u5728 DSH \u9009\u62E9\u9ED8\u8BA4\u6A21\u578B\uFF0C\u6216\u5728\u300C\u7EF4\u62A4 \u2192 \u7EDF\u4E00\u8BBE\u7F6E\u300D\u586B\u5199 provider/model \u540E\u91CD\u8BD5\u3002";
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
