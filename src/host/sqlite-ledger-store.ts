/**
 * SQLite-backed durable v3 ledger store.
 *
 * The public API mirrors LedgerStore so TaskCenterService, tools and HTTP
 * handlers stay unchanged. Mutations run through a copy-on-write draft and
 * persist only changed task rows plus a small ledger document (settings and
 * other top-level sections), instead of rewriting the whole ledger JSON.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { TaskV3 } from "../shared/task-v3.js";
import {
  LedgerFormatError,
  LEDGER_SCHEMA_VERSION,
  createEmptyLedgerV3,
  validateTaskV3Record,
  type TaskLedgerV3,
} from "../shared/ledger-v3.js";
import {
  assertTaskVersion,
  LedgerTaskNotFoundError,
  type LedgerStoreOptions,
  type LedgerStoreLike,
} from "./ledger-store.js";
import { createCowDraft } from "./cow-draft.js";
import { migrateJsonLedgerToSqlite } from "./sqlite-migration.js";

export interface SqliteLedgerStoreOptions extends LedgerStoreOptions {
  /** Optional legacy JSON ledger path used for automatic one-time migration. */
  jsonPath?: string;
}

interface ChangeSet {
  upserted: string[];
  deleted: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const SCHEMA_SQL = `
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
  changed_ids TEXT NOT NULL
);
`;

function checkLedgerShape(ledger: TaskLedgerV3): void {
  if (!isRecord(ledger)) throw new LedgerFormatError("invalid-ledger", "ledger must be an object");
  if (ledger.schemaVersion !== LEDGER_SCHEMA_VERSION) {
    throw new LedgerFormatError(
      "unsupported-schema",
      `unsupported ledger schemaVersion ${JSON.stringify(ledger.schemaVersion)}; this build reads v3 only`,
    );
  }
  if (!Number.isInteger(ledger.revision) || ledger.revision < 0) {
    throw new LedgerFormatError("invalid-ledger", "ledger revision must be a non-negative integer");
  }
  if (!Array.isArray(ledger.tasks)) throw new LedgerFormatError("invalid-ledger", "ledger tasks must be an array");
  if (ledger.settings === undefined) ledger.settings = {};
  if (!isRecord(ledger.settings)) throw new LedgerFormatError("invalid-ledger", "ledger settings must be an object");
}

function ledgerDoc(ledger: TaskLedgerV3): Record<string, unknown> {
  const doc: Record<string, unknown> = { ...ledger };
  delete doc.schemaVersion;
  delete doc.revision;
  delete doc.tasks;
  return doc;
}

function metaValue(rows: Map<string, string>, key: string): string | undefined {
  return rows.get(key);
}

export class SqliteLedgerStore implements LedgerStoreLike {
  readonly filePath: string;
  readonly backupDir: string;
  readonly #now: () => number;
  readonly #maxBackups: number;
  readonly #jsonPath: string | undefined;
  #db: DatabaseSync | undefined;
  #state: TaskLedgerV3 | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #listeners = new Set<(ledger: TaskLedgerV3) => void>();
  #taskById = new Map<string, TaskV3>();
  #order: string[] = [];

  constructor(options: SqliteLedgerStoreOptions) {
    if (!options?.filePath) throw new Error("SqliteLedgerStore requires a filePath");
    this.filePath = options.filePath;
    this.backupDir = options.backupDir ?? path.join(path.dirname(options.filePath), "backups");
    this.#now = options.now ?? (() => Date.now());
    this.#maxBackups = options.maxBackups ?? 8;
    this.#jsonPath = options.jsonPath;
  }

  async load(): Promise<TaskLedgerV3> {
    if (this.#state !== undefined) return this.#state;
    await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath) && this.#jsonPath !== undefined && fs.existsSync(this.#jsonPath)) {
      await migrateJsonLedgerToSqlite({
        jsonPath: this.#jsonPath,
        sqlitePath: this.filePath,
        backupDir: this.backupDir,
        now: this.#now,
      });
    }
    this.#open();
    this.#initSchema();
    const meta = this.#readMeta();
    if (metaValue(meta, "revision") === undefined) {
      this.#state = createEmptyLedgerV3();
      this.#taskById = new Map();
      this.#order = [];
      return this.#state;
    }
    const revision = Number(metaValue(meta, "revision"));
    if (!Number.isInteger(revision) || revision < 0) {
      throw new LedgerFormatError("invalid-ledger", "SQLite meta revision must be a non-negative integer");
    }
    let doc: Record<string, unknown>;
    try {
      const parsed = JSON.parse(metaValue(meta, "doc") ?? "{}");
      if (!isRecord(parsed)) throw new Error("doc must be an object");
      doc = parsed;
    } catch {
      throw new LedgerFormatError("invalid-ledger", "SQLite meta doc is not valid JSON");
    }
    let order: string[];
    try {
      const parsed = JSON.parse(metaValue(meta, "task_order") ?? "[]");
      if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== "string")) throw new Error("bad order");
      order = parsed as string[];
    } catch {
      throw new LedgerFormatError("invalid-ledger", "SQLite task_order is not valid JSON");
    }
    const rows = this.#db!.prepare("SELECT id, payload FROM tasks").all() as Array<{ id: string; payload: string }>;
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
    checkLedgerShape(ledger);
    this.#state = ledger;
    this.#taskById = byId;
    this.#order = tasks.map((task) => task.id);
    return ledger;
  }

  get snapshot(): TaskLedgerV3 {
    if (this.#state === undefined) throw new Error("ledger not loaded; call load() first");
    return this.#state;
  }

  subscribe(listener: (ledger: TaskLedgerV3) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(ledger: TaskLedgerV3): void {
    for (const listener of [...this.#listeners]) {
      try { listener(ledger); } catch { /* a listener must not break the writer */ }
    }
  }

  #open(): void {
    if (this.#db !== undefined) return;
    try {
      const db = new DatabaseSync(this.filePath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      db.exec("PRAGMA foreign_keys = ON");
      db.exec("PRAGMA busy_timeout = 5000");
      this.#db = db;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code ?? String(error);
      throw new LedgerFormatError("unreadable", `cannot open SQLite ledger: ${code}`);
    }
  }

  #initSchema(): void {
    this.#db!.exec(SCHEMA_SQL);
  }

  #readMeta(): Map<string, string> {
    const rows = this.#db!.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
    return new Map(rows.map((row) => [row.key, row.value]));
  }

  mutate<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<{ result: T; revision: number }> {
    const run = this.#queue.then(() => this.#commit(reason, mutator));
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async #commit<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<{ result: T; revision: number }> {
    const before = await this.load();
    const { draft, materialize } = createCowDraft(before);
    const result = await mutator(draft);
    const materialized = materialize();
    const next = { ...materialized, revision: before.revision + 1 } as TaskLedgerV3;
    checkLedgerShape(next);

    const nextTasks = next.tasks;
    const nextIds = new Set<string>();
    const upserted: TaskV3[] = [];
    const upsertedIds: string[] = [];
    const nextOrder: string[] = [];
    for (let index = 0; index < nextTasks.length; index += 1) {
      const task = nextTasks[index];
      const previous = isRecord(task) && typeof task.id === "string" ? this.#taskById.get(task.id) : undefined;
      const unchanged = previous !== undefined && previous === task;
      if (!unchanged) validateTaskV3Record(task, `tasks[${index}]`);
      if (nextIds.has(task.id)) throw new LedgerFormatError("invalid-ledger", `duplicate task id: ${task.id}`);
      nextIds.add(task.id);
      nextOrder.push(task.id);
      if (!unchanged) {
        upserted.push(task);
        upsertedIds.push(task.id);
      }
    }
    const deletedIds = this.#order.filter((id) => !nextIds.has(id));
    const orderChanged = nextOrder.length !== this.#order.length
      || nextOrder.some((id, index) => id !== this.#order[index]);
    const changes: ChangeSet = { upserted: upsertedIds, deleted: deletedIds };

    this.#persist({ next, upserted, deletedIds, nextOrder, orderChanged, changes, reason });

    this.#state = next;
    for (const id of deletedIds) this.#taskById.delete(id);
    for (const task of upserted) this.#taskById.set(task.id, task);
    this.#order = nextOrder;
    this.#emit(next);
    return { result, revision: next.revision };
  }

  #persist(input: {
    next: TaskLedgerV3;
    upserted: TaskV3[];
    deletedIds: string[];
    nextOrder: string[];
    orderChanged: boolean;
    changes: ChangeSet;
    reason: string;
  }): void {
    const db = this.#db!;
    const doc = ledgerDoc(input.next);
    const docJson = JSON.stringify(doc);
    db.exec("BEGIN IMMEDIATE");
    try {
      if (input.upserted.length > 0) {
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
        for (const task of input.upserted) {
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
      }
      if (input.deletedIds.length > 0) {
        const remove = db.prepare("DELETE FROM tasks WHERE id = ?");
        for (const id of input.deletedIds) remove.run(id);
      }
      const setMeta = db.prepare(`
        INSERT INTO meta (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `);
      setMeta.run("revision", String(input.next.revision));
      setMeta.run("doc", docJson);
      if (input.orderChanged) setMeta.run("task_order", JSON.stringify(input.nextOrder));
      const change = db.prepare(`
        INSERT INTO task_changes (revision, reason, changed_at, changed_ids)
        VALUES (?, ?, ?, ?)
      `);
      change.run(input.next.revision, input.reason, this.#now(), JSON.stringify(input.changes));
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* transaction already closed */ }
      throw error;
    }
  }

  mutateTask<T>(
    taskId: string,
    ifVersion: number,
    reason: string,
    mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>,
  ): Promise<{ result: T; revision: number }> {
    return this.mutate(reason, async (draft) => {
      const task = draft.tasks.find((candidate) => candidate.id === taskId) as TaskV3 | undefined;
      if (task === undefined) throw new LedgerTaskNotFoundError(taskId);
      assertTaskVersion(task, ifVersion);
      return mutator(task, draft);
    });
  }

  async listBackups(): Promise<string[]> {
    try {
      const names = await fsp.readdir(this.backupDir);
      return names
        .filter((name) => name.endsWith(".bak.json") || name.endsWith(".bak.sqlite"))
        .sort()
        .map((name) => path.join(this.backupDir, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
      throw error;
    }
  }

  async restoreBackup(_backupFile: string): Promise<TaskLedgerV3> {
    throw new Error("backup restore is not implemented yet for SqliteLedgerStore");
  }

  /** Close the SQLite connection (primarily for tests and graceful shutdown). */
  close(): void {
    if (this.#db !== undefined) {
      try { this.#db.close(); } catch { /* already closed */ }
      this.#db = undefined;
    }
  }

  get maxBackups(): number {
    return this.#maxBackups;
  }

  get legacyJsonPath(): string | undefined {
    return this.#jsonPath;
  }
}
