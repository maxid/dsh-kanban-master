import type { TaskCenterService } from "./task-center.js";
import type { ExecutionBackend, ExecutionEngine } from "./execution.js";
export interface RunLease {
    id: string;
    ownerInstance: string;
    acquiredAt: number;
    heartbeatAt: number;
    expiresAt: number;
    generation: number;
}
export interface RunSupervisorOptions {
    service: TaskCenterService;
    engine?: ExecutionEngine;
    backend?: ExecutionBackend;
    ownerInstance?: string;
    leaseMs?: number;
    now?: () => number;
    /** how many interrupted runs one reconcile may auto-resume (default 3) */
    maxAutoResumes?: number;
    /** DSH's own session-auto-resume is enabled: we must not start a second resumer */
    sessionAutoResume?: boolean;
    /** A desktop may be restoring or waiting for a decision on just some sessions. */
    restoringSessions?: () => Promise<Set<string>>;
}
export interface ReconcileReport {
    adopted: string[];
    interrupted: string[];
    resumed: string[];
    skipped: string[];
}
export declare class RunSupervisor {
    #private;
    readonly service: TaskCenterService;
    readonly engine?: ExecutionEngine;
    readonly backend?: ExecutionBackend;
    readonly ownerInstance: string;
    readonly leaseMs: number;
    constructor(options: RunSupervisorOptions);
    /** Acquire the execution lease atomically. With ifVersion the task version is CAS-checked too. */
    acquire(executionId: string, options?: {
        ifVersion?: number;
    }): Promise<boolean>;
    /** Renew only a lease owned by this instance. */
    heartbeat(executionId: string): Promise<boolean>;
    release(executionId: string): Promise<boolean>;
    /** Startup/hot-reload: adopt live agents, interrupt dead runs, optionally resume within a budget. */
    reconcile(options?: {
        autoResume?: boolean;
    }): Promise<ReconcileReport>;
    /** Graceful host shutdown: running runs become interrupted and leases are cleared. */
    shutdown(): Promise<string[]>;
}
