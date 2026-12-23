export interface SqliteMigrationOptions {
    jsonPath: string;
    sqlitePath: string;
    backupDir?: string;
    now?: () => number;
}
export interface SqliteMigrationResult {
    migrated: boolean;
    alreadyMigrated: boolean;
    jsonPath: string;
    sqlitePath: string;
    backupPath: string;
    markerPath: string;
    revision: number;
    taskCount: number;
    sha256: string;
}
export interface RollbackSqliteOptions {
    sqlitePath: string;
    jsonPath?: string;
    backupDir?: string;
    now?: () => number;
    /** Export to an arbitrary path without touching the SQLite files. */
    out?: string;
}
export interface RollbackSqliteResult {
    ok: true;
    out: string;
    revision: number;
    taskCount: number;
    sqlitePath: string;
    backupPath: string | null;
    removedSqlite: boolean;
}
export declare function defaultSqlitePath(dshHome: string): string;
export declare function migrationMarkerPath(jsonPath: string): string;
/**
 * Import a v3 JSON ledger into a new SQLite database.
 * Idempotent when the existing DB was migrated from the same JSON bytes.
 */
export declare function migrateJsonLedgerToSqlite(options: SqliteMigrationOptions): Promise<SqliteMigrationResult>;
/** Export SQLite state back to v3 JSON and (for rollback) remove SQLite files after verification. */
export declare function rollbackSqliteToJson(options: RollbackSqliteOptions): Promise<RollbackSqliteResult>;
