/** Shared SQLite schema and read/write helpers for ledger storage and migration. */
import type { DatabaseSync } from "node:sqlite";

import {
  LedgerFormatError,
  LEDGER_SCHEMA_VERSION,
  validateTaskV3Record,
  type TaskLedgerV3,
} from "../shared/ledger-v3.js";
import type { TaskV3 } from "../shared/task-v3.js";

export const SQLITE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  trashed_at INTEGER,
  version INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_board
  ON tasks(workspace_id, status, trashed_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_status
  ON tasks(status, updated_at DESC);
CREATE TABLE IF NOT EXISTS task_changes (
  revision INTEGER PRIMARY KEY,
  reason TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  changed_ids TEXT NOT NULL,
  ledger_changed INTEGER NOT NULL DEFAULT 0
);
`;

export function configureSqlite(db: DatabaseSync, synchronous: "NORMAL" | "FULL" = "NORMAL"): void {
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`PRAGMA synchronous = ${synchronous}`);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
}

export function ledgerDocument(ledger: TaskLedgerV3): Record<string, unknown> {
  const doc: Record<string, unknown> = { ...ledger };
  delete doc.schemaVersion;
  delete doc.revision;
  delete doc.tasks;
  return doc;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Read a complete v3 ledger from a database; undefined means a fresh empty DB. */
export function readLedgerFromDatabase(db: DatabaseSync): TaskLedgerV3 | undefined {
  const metaRows = db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
  const meta = new Map(metaRows.map((row) => [row.key, row.value]));
  const revisionRaw = meta.get("revision");
  if (revisionRaw === undefined) return undefined;
  const revision = Number(revisionRaw);
  if (!Number.isInteger(revision) || revision < 0) {
    throw new LedgerFormatError("invalid-ledger", "SQLite meta revision must be a non-negative integer");
  }
  let doc: Record<string, unknown>;
  try {
    const parsed = JSON.parse(meta.get("doc") ?? "{}");
    if (!isRecord(parsed)) throw new Error("doc must be an object");
    doc = parsed;
  } catch {
    throw new LedgerFormatError("invalid-ledger", "SQLite meta doc is not valid JSON");
  }
  let order: string[];
  try {
    const parsed = JSON.parse(meta.get("task_order") ?? "[]");
    if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== "string")) throw new Error("bad order");
    order = parsed as string[];
  } catch {
    throw new LedgerFormatError("invalid-ledger", "SQLite task_order is not valid JSON");
  }
  const rows = db.prepare("SELECT id, payload FROM tasks").all() as Array<{ id: string; payload: string }>;
  const byId = new Map<string, TaskV3>();
  for (const row of rows) {
    let task: unknown;
    try {
      task = JSON.parse(row.payload);
    } catch {
      throw new LedgerFormatError("invalid-ledger", `SQLite task ${row.id} payload is not valid JSON`);
    }
    validateTaskV3Record(task, `tasks[${row.id}]`);
    if (task.id !== row.id) throw new LedgerFormatError("invalid-ledger", `SQLite task row id mismatch: ${row.id}`);
    byId.set(row.id, task);
  }
  const tasks: TaskV3[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    if (seen.has(id)) throw new LedgerFormatError("invalid-ledger", `duplicate task id: ${id}`);
    const task = byId.get(id);
    if (task === undefined) throw new LedgerFormatError("invalid-ledger", `SQLite task_order references missing task: ${id}`);
    seen.add(id);
    tasks.push(task);
  }
  if (byId.size !== seen.size) {
    throw new LedgerFormatError("invalid-ledger", "SQLite tasks table contains rows not present in task_order");
  }
  const ledger = { ...doc, schemaVersion: LEDGER_SCHEMA_VERSION, revision, tasks } as TaskLedgerV3;
  if (ledger.settings === undefined) ledger.settings = {};
  if (!isRecord(ledger.settings)) throw new LedgerFormatError("invalid-ledger", "ledger settings must be an object");
  return ledger;
}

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
export function writeLedgerToDatabase(db: DatabaseSync, ledger: TaskLedgerV3, options: WriteLedgerOptions = {}): void {
  const docJson = JSON.stringify(ledgerDocument(ledger));
  const order = ledger.tasks.map((task) => task.id);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (options.replace) db.exec("DELETE FROM tasks");
    const upsert = db.prepare(`
      INSERT INTO tasks (id, workspace_id, status, priority, updated_at, trashed_at, version, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        status = excluded.status,
        priority = excluded.priority,
        updated_at = excluded.updated_at,
        trashed_at = excluded.trashed_at,
        version = excluded.version,
        payload = excluded.payload
    `);
    for (const task of ledger.tasks) {
      upsert.run(
        task.id,
        task.workspaceId,
        task.status,
        task.priority,
        task.updatedAt,
        task.trashedAt === undefined ? null : task.trashedAt,
        task.version,
        JSON.stringify(task),
      );
    }
    const setMeta = db.prepare(`
      INSERT INTO meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    setMeta.run("revision", String(ledger.revision));
    setMeta.run("doc", docJson);
    setMeta.run("task_order", JSON.stringify(order));
    for (const [key, value] of Object.entries(options.extraMeta ?? {})) setMeta.run(key, value);
    if (options.reason !== undefined) {
      db.prepare(`
        INSERT INTO task_changes (revision, reason, changed_at, changed_ids, ledger_changed)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(revision) DO UPDATE SET reason = excluded.reason, changed_at = excluded.changed_at, changed_ids = excluded.changed_ids, ledger_changed = excluded.ledger_changed
      `).run(
        ledger.revision,
        options.reason,
        options.changedAt ?? Date.now(),
        JSON.stringify({ upserted: order, deleted: [] }),
        options.ledgerChanged === false ? 0 : 1,
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* transaction already closed */ }
    throw error;
  }
}
