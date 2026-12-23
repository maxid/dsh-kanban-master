import type { TaskV3 } from "../shared/task-v3.js";
import { type TaskLedgerV3 } from "../shared/ledger-v3.js";
export type LedgerListener = (ledger: TaskLedgerV3) => void;
export interface LedgerStoreOptions {
    filePath: string;
    backupDir?: string;
    now?: () => number;
    /** How many previous revisions to keep (default 8). */
    maxBackups?: number;
}
export interface LedgerMutation<T> {
    result: T;
    revision: number;
}
export interface LedgerChange {
    revision: number;
    reason: string;
    changedAt: number;
    upserted: string[];
    deleted: string[];
    ledgerChanged: boolean;
}
export declare function ledgerMetaFingerprint(ledger: TaskLedgerV3): string;
/** Shared storage contract implemented by the JSON and SQLite ledger stores. */
export interface LedgerStoreLike {
    readonly filePath: string;
    readonly backupDir: string;
    load(): Promise<TaskLedgerV3>;
    readonly snapshot: TaskLedgerV3;
    subscribe(listener: LedgerListener): () => void;
    /** Optional indexed task lookup for incremental HTTP responses. */
    getTask?(taskId: string): TaskV3 | undefined;
    mutate<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<LedgerMutation<T>>;
    mutateTask<T>(taskId: string, ifVersion: number, reason: string, mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>): Promise<LedgerMutation<T>>;
    listBackups(): Promise<string[]>;
    restoreBackup(backupFile: string): Promise<TaskLedgerV3>;
    changesSince(since: number): LedgerChange[];
    close?(): void;
}
export declare class LedgerVersionConflictError extends Error {
    readonly code = "revision-conflict";
    readonly taskId: string;
    readonly expected: number;
    readonly actual: number;
    constructor(taskId: string, expected: number, actual: number);
}
export declare class LedgerTaskNotFoundError extends Error {
    readonly code = "not-found";
    readonly taskId: string;
    constructor(taskId: string);
}
/** `ifVersion` uses exact equality (see ADR-0001): a stale write conflicts. */
export declare function assertTaskVersion(task: Pick<TaskV3, "id" | "version">, ifVersion: number): void;
export declare class LedgerStore {
    #private;
    readonly filePath: string;
    readonly backupDir: string;
    constructor(options: LedgerStoreOptions);
    /** Load the ledger from disk. ENOENT yields an empty v3 ledger. */
    load(): Promise<TaskLedgerV3>;
    /** The current in-memory snapshot (do not mutate it in place). */
    get snapshot(): TaskLedgerV3;
    /** Subscribe to committed snapshot changes (used by the SSE layer later). */
    subscribe(listener: LedgerListener): () => void;
    /** Run one mutation in the single serialized write lane. */
    mutate<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<LedgerMutation<T>>;
    changesSince(since: number): LedgerChange[];
    /**
     * Mutate one task under `ifVersion`. A missing task or a stale version rejects
     * before any write; callers can map `revision-conflict` to HTTP 409.
     */
    mutateTask<T>(taskId: string, ifVersion: number, reason: string, mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>): Promise<LedgerMutation<T>>;
    /** All backup files, oldest first. */
    listBackups(): Promise<string[]>;
    /**
     * Restore a previous validated ledger from a backup file. The current file
     * is backed up first and the restored ledger gets a fresh revision.
     */
    restoreBackup(backupFile: string): Promise<TaskLedgerV3>;
}
/** Default ledger path under a resolved DSH home. */
export declare function defaultLedgerPath(dshHome: string): string;
