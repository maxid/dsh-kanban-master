import type { TaskActor, TaskV3 } from "../shared/task-v3.js";
import { type TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { ObservationRunner } from "./observation.js";
import type { ExecutionEngine } from "./execution.js";
import { type SchedulerService } from "./scheduler.js";
import type { GitIsolationCoordinator } from "./git-execution.js";
import { blockedByDependency } from "../shared/gates.js";
import { type LedgerStoreLike } from "./ledger-store.js";
export type ActorKind = TaskActor["kind"];
export declare class TaskCenterError extends Error {
    readonly code: string;
    readonly status: number;
    constructor(code: string, message: string, status?: number);
}
export interface DispatchResult<T = unknown> {
    data: T;
    revision: number;
}
export declare class TaskCenterService {
    #private;
    readonly store: LedgerStoreLike;
    observationRunner?: ObservationRunner;
    executionEngine?: ExecutionEngine;
    scheduler?: SchedulerService;
    gitIsolation?: GitIsolationCoordinator;
    workspacePathForTask?: (task: TaskV3) => string | undefined;
    /** Host workspace registry creator; absent when the host cannot create workspaces. */
    workspaceCreator?: (input: {
        path: string;
        title?: string;
    }) => Promise<{
        id: string;
        title?: string;
        path?: string;
    }> | {
        id: string;
        title?: string;
        path?: string;
    };
    constructor(options: {
        store: LedgerStoreLike;
        now?: () => number;
    });
    /** Load the ledger once; concurrent callers share the same promise. */
    init(): Promise<void>;
    ready(): Promise<TaskLedgerV3>;
    get revision(): number;
    snapshot(): TaskLedgerV3;
    subscribe(listener: (ledger: TaskLedgerV3) => void): () => void;
    dispatch(op: string, payload?: Record<string, unknown>, options?: {
        actorKind?: ActorKind;
        sessionId?: string;
    }): Promise<DispatchResult>;
    /** List tasks with optional exact-match filters (read-only convenience). */
    listTasks(query?: {
        status?: string;
        workspaceId?: string;
    }): Promise<DispatchResult<TaskV3[]>>;
    /** Cursor-paginated task listing for large ledgers and external callers. */
    listTasksPage(query?: {
        status?: string | undefined;
        workspaceId?: string | undefined;
        limit?: string | number | undefined;
        cursor?: string | undefined;
    }): Promise<DispatchResult<{
        items: TaskV3[];
        total: number;
        nextCursor: string | null;
    }>>;
    /** Net incremental task changes since a ledger revision, or resync when unavailable/unsafe. */
    deltaSince(since: number): Promise<DispatchResult<{
        resync: boolean;
        tasks: TaskV3[];
        deleted: string[];
        dependencyBlocks?: ReturnType<typeof blockedByDependency>;
    }>>;
    getTask(id: string): Promise<DispatchResult<TaskV3>>;
    close(): Promise<void>;
    get closed(): boolean;
}
export declare function taskCenterErrorStatus(error: unknown): {
    status: number;
    code: string;
    message: string;
};
