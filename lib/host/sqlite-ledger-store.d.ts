import type { TaskV3 } from "../shared/task-v3.js";
import { type TaskLedgerV3 } from "../shared/ledger-v3.js";
import { type LedgerChange, type LedgerStoreOptions, type LedgerStoreLike } from "./ledger-store.js";
export interface SqliteLedgerStoreOptions extends LedgerStoreOptions {
    /** Optional legacy JSON ledger path used for automatic one-time migration. */
    jsonPath?: string;
    /** Minimum interval between automatic SQLite backup snapshots (default 5 minutes). */
    backupIntervalMs?: number;
}
export declare class SqliteLedgerStore implements LedgerStoreLike {
    #private;
    readonly filePath: string;
    readonly backupDir: string;
    constructor(options: SqliteLedgerStoreOptions);
    load(): Promise<TaskLedgerV3>;
    get snapshot(): TaskLedgerV3;
    getTask(taskId: string): TaskV3 | undefined;
    subscribe(listener: (ledger: TaskLedgerV3) => void): () => void;
    mutate<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<{
        result: T;
        revision: number;
    }>;
    mutateTask<T>(taskId: string, ifVersion: number, reason: string, mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>): Promise<{
        result: T;
        revision: number;
    }>;
    changesSince(since: number): LedgerChange[];
    listBackups(): Promise<string[]>;
    restoreBackup(backupFile: string): Promise<TaskLedgerV3>;
    /** Close the SQLite connection (primarily for tests and graceful shutdown). */
    close(): void;
    get maxBackups(): number;
    get legacyJsonPath(): string | undefined;
}
