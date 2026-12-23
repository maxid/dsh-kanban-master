import { type TaskModelRef, type TaskV3 } from "../shared/task-v3.js";
import { type TaskSortBy } from "../shared/task-order.js";
import { type TaskCenterService } from "./task-center.js";
import { type RetryPolicy } from "./retry-policy.js";
import type { RunSupervisor } from "./run-supervisor.js";
import type { GitIsolationCoordinator } from "./git-execution.js";
export interface ExecutionCompletion {
    ok: boolean;
    error?: string;
}
/** Parse the unified settings model string ("provider/model") into a task model reference. */
export declare function parseModelSetting(value: string | undefined): TaskModelRef | undefined;
/** A task-pinned model wins; otherwise fall back to the unified settings model. */
export declare function resolveExecutionModel(task: Pick<TaskV3, "model">, settingsModel?: string): TaskModelRef | undefined;
/** The prompt seen by an execution includes the last human rejection reason. */
export declare function buildExecutionPrompt(task: TaskV3): string;
export interface ExecutionStartRequest {
    task: TaskV3;
    executionId: string;
    attempt: number;
    continuationRound: number;
    /** Session to reuse for a continuation; undefined creates a new session. */
    resumeSessionId?: string;
    /** A retry may rearm the previous Goal; a checkpoint handoff has a new objective. */
    retry?: {
        automatic: boolean;
        goalId?: string;
    };
    prompt: string;
    /** Persist the real session and recheck cancellation before waking the DSH driver. */
    beforeSubmit?: (session: {
        sessionId: string;
        model: TaskModelRef;
        fromSeq: number;
    }) => Promise<void>;
}
export interface ExecutionHandle {
    sessionId: string;
    goalId?: string;
    model?: TaskModelRef;
    completion: Promise<ExecutionCompletion>;
    cancel?: () => void | Promise<void>;
}
export interface ExecutionBackend {
    start(request: ExecutionStartRequest): Promise<ExecutionHandle>;
    isAlive?(sessionId: string): boolean | Promise<boolean>;
    adopt?(sessionId: string, fromSeq?: number, taskTitle?: string): ExecutionHandle | undefined;
    /** Release backend-owned resources (for example live DSH session handles) when the host plugin unloads. */
    dispose?(): void | Promise<void>;
}
export interface ExecutionEngineOptions {
    service: TaskCenterService;
    backend: ExecutionBackend;
    maxConcurrent?: number;
    now?: () => number;
    /** When present, failed settlements are classified by INT-313 policy and scheduled for auto retry/resume. */
    retryPolicy?: Partial<RetryPolicy>;
    /** Injectable timer (tests). Return a cancel function when possible. */
    scheduleTimer?: (callback: () => void, delayMs: number) => (() => void) | void;
    /** Resolve the task's workspace root (worktree preparation needs it). */
    workspacePathForTask?: (task: TaskV3) => string | undefined;
    /** When present and a task is `isolation: "worktree"`, prepare/collect git worktree evidence. */
    gitIsolation?: GitIsolationCoordinator;
}
export declare class ExecutionEngine {
    #private;
    readonly service: TaskCenterService;
    readonly backend: ExecutionBackend;
    readonly maxConcurrent: number;
    /** Optional INT-311 lease supervisor; when attached, dispatch acquires a lease and renews it. */
    supervisor?: RunSupervisor;
    constructor(options: ExecutionEngineOptions);
    get activeCount(): number;
    owns(executionId: string): boolean;
    wakeQueue(): void;
    dispose(): void;
    get queuedCount(): number;
    get busy(): boolean;
    waitForIdle(): Promise<void>;
    /** Enqueue/start one execution record. Refuses when a run is already active for the task. */
    startTask(taskId: string, options?: {
        ifVersion?: number;
        promoteBacklog?: boolean;
        resumeFrom?: string;
        retryFrom?: string;
        reusePreviousSession?: boolean;
        groupId?: string;
        scheduled?: boolean;
        autoRetry?: boolean;
        progress?: boolean;
        sortBy?: TaskSortBy;
    }): Promise<{
        executionId: string;
        state: "queued" | "running";
    }>;
    adopt(executionId: string, taskId: string, sessionId: string, fromSeq?: number, taskTitle?: string): void;
    /**
     * Re-plan failed auto-progress runs that have no scheduled retry. This
     * recovers failures classified as unknown by an older classifier after a
     * restart, and re-arms tasks whose human hold was explicitly cleared.
     */
    recoverRetryableFailures(options?: {
        taskIds?: string[];
        immediate?: boolean;
    }): Promise<number>;
    /** Re-arm pending nextRetryAt timers after a host restart. Returns number of timers scheduled. */
    schedulePendingRetries(): number;
    /** Cancel a queued or running execution; a user stop never auto-retries. */
    stop(executionId: string): Promise<boolean>;
    /** Retry in the previous execution session with a distinct attempt record. */
    retry(executionId: string, options?: {
        sortBy?: TaskSortBy;
    }): Promise<{
        executionId: string;
        state: "queued" | "running";
    }>;
    /** Continue from a previous execution session (same session when possible). */
    resume(executionId: string, options?: {
        sortBy?: TaskSortBy;
    }): Promise<{
        executionId: string;
        state: "queued" | "running";
    }>;
    /**
     * Startup reconciliation: adopt live sessions (best effort), mark orphaned
     * running runs interrupted, restore queued runs. No run stays 'running'
     * forever merely because the host restarted.
     */
    reconcile(options?: {
        autoResume?: boolean;
    }): Promise<{
        adopted: number;
        interrupted: number;
        queued: number;
    }>;
}
