/** Shared SQLite schema and read/write helpers for ledger storage and migration. */
import type { DatabaseSync } from "node:sqlite";
import { type TaskLedgerV3 } from "../shared/ledger-v3.js";
export declare const SQLITE_SCHEMA_SQL = "\nCREATE TABLE IF NOT EXISTS meta (\n  key TEXT PRIMARY KEY,\n  value TEXT NOT NULL\n);\nCREATE TABLE IF NOT EXISTS tasks (\n  id TEXT PRIMARY KEY,\n  workspace_id TEXT NOT NULL,\n  status TEXT NOT NULL,\n  priority TEXT NOT NULL,\n  updated_at INTEGER NOT NULL,\n  trashed_at INTEGER,\n  version INTEGER NOT NULL,\n  payload TEXT NOT NULL\n);\nCREATE INDEX IF NOT EXISTS idx_tasks_board\n  ON tasks(workspace_id, status, trashed_at, updated_at DESC);\nCREATE INDEX IF NOT EXISTS idx_tasks_status\n  ON tasks(status, updated_at DESC);\nCREATE TABLE IF NOT EXISTS task_changes (\n  revision INTEGER PRIMARY KEY,\n  reason TEXT NOT NULL,\n  changed_at INTEGER NOT NULL,\n  changed_ids TEXT NOT NULL,\n  ledger_changed INTEGER NOT NULL DEFAULT 0\n);\n";
export declare function configureSqlite(db: DatabaseSync, synchronous?: "NORMAL" | "FULL"): void;
export declare function ledgerDocument(ledger: TaskLedgerV3): Record<string, unknown>;
/** Read a complete v3 ledger from a database; undefined means a fresh empty DB. */
export declare function readLedgerFromDatabase(db: DatabaseSync): TaskLedgerV3 | undefined;
export interface WriteLedgerOptions {
    /** Replace every task row and ledger doc rather than assuming a fresh DB. */
    replace?: boolean;
    /** Optional change-log row to append at the ledger revision. */
    reason?: string;
    changedAt?: number;
    ledgerChanged?: boolean;
    extraMeta?: Record<string, string>;
}
/** Write a complete ledger inside a transaction. */
export declare function writeLedgerToDatabase(db: DatabaseSync, ledger: TaskLedgerV3, options?: WriteLedgerOptions): void;
