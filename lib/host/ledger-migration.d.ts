import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
export interface MigrationIssue {
    code: string;
    severity: "error" | "warning";
    message: string;
    source?: "super-kanban" | "dsh-taskboard" | "ledger";
    taskId?: string;
}
export interface MigrationReport {
    counts: {
        superKanban: number;
        dshTaskboard: number;
        unified: number;
        status: Record<string, number>;
        priority: Record<string, number>;
        origin: Record<string, number>;
    };
    issues: MigrationIssue[];
    dedupeCandidates: Array<{
        titleKey: string;
        title: string;
        tasks: Array<{
            source: "super-kanban" | "dsh-taskboard";
            id: string;
        }>;
    }>;
}
export interface MigrationPlanResult {
    ok: boolean;
    ledger?: TaskLedgerV3;
    report: MigrationReport;
}
export interface MigrationPaths {
    dshHome: string;
    superKanbanState: string;
    taskboardLedger: string;
    targetLedger: string;
    workDir: string;
    manifest: string;
    backupsDir: string;
}
export declare function migrationPaths(dshHome: string): MigrationPaths;
/** Pure migration plan: no filesystem writes. */
export declare function planMigration(skDoc: unknown, tbDoc: unknown): MigrationPlanResult;
/** Read both legacy ledgers and return the plan. Never writes anything. */
export declare function dryRunMigration(options: {
    dshHome: string;
}): Promise<MigrationPlanResult>;
export interface MigrationManifest {
    version: 1;
    status: "prepared" | "applied" | "rolled-back";
    startedAt: string;
    appliedAt?: string;
    rolledBackAt?: string;
    sourceHashes: {
        superKanban: string;
        taskboard: string;
    };
    backups: {
        superKanban: {
            file: string;
            sha256: string;
        };
        taskboard: {
            file: string;
            sha256: string;
        };
    };
    targetExisted: boolean;
    targetRevisionBefore?: number;
    count: number;
}
export interface ApplyMigrationResult extends MigrationPlanResult {
    applied: boolean;
    alreadyApplied: boolean;
    manifest?: MigrationManifest;
    targetRevision?: number;
}
/**
 * Apply the migration. The source files are only read; before target write a
 * manifest and byte-exact backups are produced. Re-running after a full apply
 * (or after an interrupted status update) is idempotent.
 */
export declare function applyMigration(options: {
    dshHome: string;
    now?: () => number;
}): Promise<ApplyMigrationResult>;
export interface RollbackResult {
    ok: boolean;
    restored: Array<{
        file: string;
        sha256: string;
    }>;
    issue?: MigrationIssue;
}
/** Restore the two legacy ledgers byte-for-byte from the backups and drop the new target. */
export declare function rollbackMigration(options: {
    dshHome: string;
    now?: () => number;
}): Promise<RollbackResult>;
