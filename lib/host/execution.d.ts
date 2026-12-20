import type { TaskV3 } from "../shared/task-v3.js";
import { type TaskCenterService } from "./task-center.js";
export interface ExecutionCompletion {
    ok: boolean;
    error?: string;
}
/** The prompt seen by an execution includes the last human rejection reason. */
export declare function buildExecutionPrompt(task: TaskV3): string;
export interface ExecutionStartRequest {
    task: TaskV3;
    executionId: string;
    attempt: number;
    continuationRound: number;
    /** Session to reuse for a continuation; undefined creates a new session. */
    resumeSessionId?: string;
    prompt: string;
}
export interface ExecutionHandle {
    sessionId: string;
    completion: Promise<ExecutionCompletion>;
    cancel?: () => void | Promise<void>;
}
export interface ExecutionBackend {
    start(request: ExecutionStartRequest): Promise<ExecutionHandle>;
    isAlive?(sessionId: string): boolean | Promise<boolean>;
}
export interface ExecutionEngineOptions {
    service: TaskCenterService;
    backend: ExecutionBackend;
    maxConcurrent?: number;
    now?: () => number;
}
export declare class ExecutionEngine {
    #private;
    readonly service: TaskCenterService;
    readonly backend: ExecutionBackend;
    readonly maxConcurrent: number;
    constructor(options: ExecutionEngineOptions);
    get activeCount(): number;
    get queuedCount(): number;
    get busy(): boolean;
    waitForIdle(): Promise<void>;
    /** Enqueue/start one execution record. Refuses when a run is already active for the task. */
    startTask(taskId: string, options?: {
        ifVersion?: number;
        resumeFrom?: string;
    }): Promise<{
        executionId: string;
        state: "queued" | "running";
    }>;
    /** Cancel a queued or running execution; a user stop never auto-retries. */
    stop(executionId: string): Promise<boolean>;
    /** Retry a failed/interrupted/canceled run as a new execution record. */
    retry(executionId: string): Promise<{
        executionId: string;
        state: "queued" | "running";
    }>;
    /** Continue from a previous execution session (same session when possible). */
    resume(executionId: string): Promise<{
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
