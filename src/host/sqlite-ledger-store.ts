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
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import type { TaskV3 } from "../shared/task-v3.js";
import {
  LedgerFormatError,
  LEDGER_SCHEMA_VERSION,
  createEmptyLedgerV3,
  parseLedgerV3,
  validateTaskV3Record,
  type TaskLedgerV3,
} from "../shared/ledger-v3.js";
import {
  assertTaskVersion,
  ledgerMetaFingerprint,
  LedgerTaskNotFoundError,
  type LedgerChange,
  type LedgerStoreOptions,
  type LedgerStoreLike,
} from "./ledger-store.js";
import { createCowDraft, type CowDraftChanges } from "./cow-draft.js";
import { pauseRestoredWork } from "./group-selection.js";
import { migrateJsonLedgerToSqlite } from "./sqlite-migration.js";
import {
  SQLITE_SCHEMA_SQL,
  configureSqlite,
  ledgerDocument,
  readLedgerFromDatabase,
  writeLedgerToDatabase,
} from "./sqlite-format.js";

export interface SqliteLedgerStoreOptions extends LedgerStoreOptions {
  /** Optional legacy JSON ledger path used for automatic one-time migration. */
  jsonPath?: string;
  /** Minimum interval between automatic SQLite backup snapshots (default 5 minutes). */
  backupIntervalMs?: number;
}

interface ChangeSet {
  upserted: string[];
  deleted: string[];
  ledgerChanged: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

function metaValue(rows: Map<string, string>, key: string): string | undefined {
  return rows.get(key);
}

function safeTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, "-");
}

export class SqliteLedgerStore implements LedgerStoreLike {
  readonly filePath: string;
  readonly backupDir: string;
  readonly #now: () => number;
  readonly #maxBackups: number;
  readonly #backupIntervalMs: number;
  readonly #jsonPath: string | undefined;
  #db: DatabaseSync | undefined;
  #state: TaskLedgerV3 | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #listeners = new Set<(ledger: TaskLedgerV3) => void>();
  #taskById = new Map<string, TaskV3>();
  #order: string[] = [];
  #indexById = new Map<string, number>();
  #lastBackupAt: number | undefined;

  constructor(options: SqliteLedgerStoreOptions) {
    if (!options?.filePath) throw new Error("SqliteLedgerStore requires a filePath");
    this.filePath = options.filePath;
    this.backupDir = options.backupDir ?? path.join(path.dirname(options.filePath), "backups");
    this.#now = options.now ?? (() => Date.now());
    this.#maxBackups = options.maxBackups ?? 8;
    this.#backupIntervalMs = options.backupIntervalMs ?? 5 * 60_000;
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
      this.#indexById = new Map();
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
    this.#indexById = new Map(this.#order.map((id, index) => [id, index]));
    return ledger;
  }

  get snapshot(): TaskLedgerV3 {
    if (this.#state === undefined) throw new Error("ledger not loaded; call load() first");
    return this.#state;
  }

  getTask(taskId: string): TaskV3 | undefined {
    return this.#taskById.get(taskId);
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
      configureSqlite(db, "NORMAL");
      this.#db = db;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code ?? String(error);
      throw new LedgerFormatError("unreadable", `cannot open SQLite ledger: ${code}`);
    }
  }

  #initSchema(): void {
    this.#db!.exec(SQLITE_SCHEMA_SQL);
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
    const { draft, materialize, changes } = createCowDraft(before);
    const result = await mutator(draft);
    return this.#commitMaterialized(before, materialize(), reason, result, changes);
  }

  #commitMaterialized<T>(
    before: TaskLedgerV3,
    materialized: TaskLedgerV3,
    reason: string,
    result: T,
    cowChanges?: CowDraftChanges,
  ): { result: T; revision: number } {
    const next = { ...materialized, revision: before.revision + 1 } as TaskLedgerV3;
    checkLedgerShape(next);

    const nextTasks = next.tasks;
    let upserted: TaskV3[] = [];
    let upsertedIds: string[] = [];
    let deletedIds: string[] = [];
    let nextOrder: string[];
    let orderChanged: boolean;
    let nextIndex: Map<string, number> | undefined;
    if (nextTasks === before.tasks) {
      // Settings/top-level-only mutation: no task was touched, so skip the
      // full task scan and keep the existing order/index maps.
      nextOrder = this.#order;
      orderChanged = false;
    } else if (this.#tryTaskPropertyDiff(before, nextTasks, cowChanges, (tasks, ids) => {
      upserted = tasks;
      upsertedIds = ids;
    })) {
      // Only task properties changed: reuse the existing order/index maps.
      nextOrder = this.#order;
      orderChanged = false;
    } else {
      const nextIds = new Set<string>();
      nextOrder = new Array<string>(nextTasks.length);
      for (let index = 0; index < nextTasks.length; index += 1) {
        const task = nextTasks[index];
        const previous = isRecord(task) && typeof task.id === "string" ? this.#taskById.get(task.id) : undefined;
        const unchanged = previous !== undefined && previous === task;
        if (!unchanged) validateTaskV3Record(task, `tasks[${index}]`);
        if (nextIds.has(task.id)) throw new LedgerFormatError("invalid-ledger", `duplicate task id: ${task.id}`);
        nextIds.add(task.id);
        nextOrder[index] = task.id;
        if (!unchanged) {
          upserted.push(task);
          upsertedIds.push(task.id);
        }
      }
      deletedIds = this.#order.filter((id) => !nextIds.has(id));
      orderChanged = nextOrder.length !== this.#order.length
        || nextOrder.some((id, index) => id !== this.#order[index]);
      if (orderChanged) nextIndex = new Map(nextOrder.map((id, index) => [id, index]));
    }
    const ledgerChanged = ledgerMetaFingerprint(before) !== ledgerMetaFingerprint(next);
    const changes: ChangeSet = { upserted: upsertedIds, deleted: deletedIds, ledgerChanged };

    const now = this.#now();
    this.#maybeBackup(before, reason, now);
    this.#persist({ next, upserted, deletedIds, nextOrder, orderChanged, changes, reason, changedAt: now });

    this.#state = next;
    for (const id of deletedIds) this.#taskById.delete(id);
    for (const task of upserted) this.#taskById.set(task.id, task);
    this.#order = nextOrder;
    if (nextIndex !== undefined) this.#indexById = nextIndex;
    this.#emit(next);
    return { result, revision: next.revision };
  }

  #tryTaskPropertyDiff(
    before: TaskLedgerV3,
    nextTasks: TaskV3[],
    cowChanges: CowDraftChanges | undefined,
    setUpserts: (tasks: TaskV3[], ids: string[]) => void,
  ): boolean {
    if (cowChanges === undefined) return false;
    const directRoot = cowChanges.directKeys([]);
    if (directRoot?.some((key) => key === "tasks")) return false;
    // Any direct array/index/length write means structural changes (push,
    // splice, replacement); use the full diff path for those.
    if (cowChanges.directKeys(["tasks"]) !== undefined) return false;
    const dirtyKeys = cowChanges.dirtyKeys(["tasks"]);
    const tasks: TaskV3[] = [];
    const ids: string[] = [];
    for (const rawKey of dirtyKeys) {
      const index = typeof rawKey === "number" ? rawKey : Number(rawKey);
      if (!Number.isInteger(index) || index < 0 || index >= nextTasks.length) return false;
      const task = nextTasks[index];
      const previous = before.tasks[index];
      if (task === previous) continue;
      if (!isRecord(task) || typeof task.id !== "string") return false;
      // An id edit affects ordering/uniqueness; fall back to the full scan.
      if (this.#order[index] !== task.id || (isRecord(previous) && previous.id !== task.id)) return false;
      validateTaskV3Record(task, `tasks[${index}]`);
      tasks.push(task);
      ids.push(task.id);
    }
    setUpserts(tasks, ids);
    return true;
  }

  #persist(input: {
    next: TaskLedgerV3;
    upserted: TaskV3[];
    deletedIds: string[];
    nextOrder: string[];
    orderChanged: boolean;
    changes: ChangeSet;
    reason: string;
    changedAt: number;
  }): void {
    const db = this.#db!;
    const doc = ledgerDocument(input.next);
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
        INSERT INTO task_changes (revision, reason, changed_at, changed_ids, ledger_changed)
        VALUES (?, ?, ?, ?, ?)
      `);
      change.run(
        input.next.revision,
        input.reason,
        input.changedAt,
        JSON.stringify({ upserted: input.changes.upserted, deleted: input.changes.deleted }),
        input.changes.ledgerChanged ? 1 : 0,
      );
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
    const run = this.#queue.then(() => this.#mutateTask(taskId, ifVersion, reason, mutator));
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async #mutateTask<T>(
    taskId: string,
    ifVersion: number,
    reason: string,
    mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>,
  ): Promise<{ result: T; revision: number }> {
    const before = await this.load();
    const rawTask = this.#taskById.get(taskId);
    if (rawTask === undefined) throw new LedgerTaskNotFoundError(taskId);
    assertTaskVersion(rawTask, ifVersion);
    const index = this.#indexById.get(taskId);
    let task: TaskV3;
    if (index === undefined || before.tasks[index] !== rawTask) {
      // Defensive fallback; the index is rebuilt after every order change.
      const { draft, materialize, changes } = createCowDraft(before);
      const found = draft.tasks.find((candidate) => candidate.id === taskId) as TaskV3 | undefined;
      if (found === undefined) throw new LedgerTaskNotFoundError(taskId);
      assertTaskVersion(found, ifVersion);
      const result = await mutator(found, draft);
      return this.#commitMaterialized(before, materialize(), reason, result, changes);
    }
    const { draft, materialize, changes } = createCowDraft(before);
    task = draft.tasks[index] as TaskV3;
    const result = await mutator(task, draft);
    return this.#commitMaterialized(before, materialize(), reason, result, changes);
  }

  #maybeBackup(before: TaskLedgerV3, reason: string, now: number): void {
    const forced = reason.startsWith("import.");
    const hasData = before.tasks.length > 0
      || (isRecord(before.settings) && Object.keys(before.settings).length > 0);
    if (!forced) {
      if (!hasData) {
        if (this.#lastBackupAt === undefined) this.#lastBackupAt = now;
        return;
      }
      if (this.#lastBackupAt !== undefined && now - this.#lastBackupAt < this.#backupIntervalMs) return;
    }
    this.#createBackup(before.revision, reason, now);
    this.#lastBackupAt = now;
  }

  #createBackup(revision: number, reason: string, now: number): string {
    const db = this.#db!;
    fs.mkdirSync(this.backupDir, { recursive: true });
    const safeReason = reason.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40);
    const finalPath = path.join(
      this.backupDir,
      `${path.basename(this.filePath)}.${String(revision).padStart(10, "0")}.${safeTimestamp(now)}.${safeReason}.bak.sqlite`,
    );
    const tmp = path.join(this.backupDir, `.${path.basename(finalPath)}.${process.pid}.${randomUUID()}.tmp`);
    fs.rmSync(tmp, { force: true });
    try {
      const target = tmp.replaceAll("'", "''");
      db.exec(`VACUUM INTO '${target}'`);
      fs.renameSync(tmp, finalPath);
    } catch (error) {
      fs.rmSync(tmp, { force: true });
      throw error;
    }
    const sqliteBackups = fs.readdirSync(this.backupDir).filter((name) => name.endsWith(".bak.sqlite")).sort();
    for (const old of sqliteBackups.slice(0, Math.max(0, sqliteBackups.length - this.#maxBackups))) {
      fs.rmSync(path.join(this.backupDir, old), { force: true });
    }
    return finalPath;
  }

  changesSince(since: number): LedgerChange[] {
    if (this.#db === undefined) return [];
    const rows = this.#db.prepare(`
      SELECT revision, reason, changed_at, changed_ids, ledger_changed
      FROM task_changes WHERE revision > ? ORDER BY revision ASC
    `).all(since) as Array<{ revision: number; reason: string; changed_at: number; changed_ids: string; ledger_changed: number }>;
    return rows.map((row) => {
      let ids: { upserted?: unknown; deleted?: unknown } = {};
      try { ids = JSON.parse(row.changed_ids); } catch { /* malformed rows force resync via empty ids */ }
      return {
        revision: Number(row.revision),
        reason: String(row.reason),
        changedAt: Number(row.changed_at),
        upserted: Array.isArray(ids.upserted) ? ids.upserted.filter((id): id is string => typeof id === "string") : [],
        deleted: Array.isArray(ids.deleted) ? ids.deleted.filter((id): id is string => typeof id === "string") : [],
        ledgerChanged: Number(row.ledger_changed) !== 0,
      };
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

  async restoreBackup(backupFile: string): Promise<TaskLedgerV3> {
    const run = this.#queue.then(() => this.#restoreBackup(backupFile));
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async #restoreBackup(backupFile: string): Promise<TaskLedgerV3> {
    const before = await this.load();
    if (before.tasks.some((task) => task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))) {
      throw new LedgerFormatError("execution-active", "请先停止正在排队或执行的任务，再恢复备份");
    }
    let parsed: TaskLedgerV3;
    if (backupFile.endsWith(".bak.sqlite")) {
      let backupDb: DatabaseSync | undefined;
      try {
        backupDb = new DatabaseSync(backupFile, { readOnly: true });
        const ledger = readLedgerFromDatabase(backupDb);
        if (ledger === undefined) throw new LedgerFormatError("invalid-ledger", "backup ledger is empty");
        parsed = ledger;
      } catch (error) {
        if (error instanceof LedgerFormatError) throw error;
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") throw error;
        throw new LedgerFormatError("invalid-ledger", `cannot read SQLite backup: ${String((error as Error)?.message ?? error)}`);
      } finally {
        try { backupDb?.close(); } catch { /* ignore */ }
      }
    } else if (backupFile.endsWith(".bak.json")) {
      let text: string;
      try {
        text = await fsp.readFile(backupFile, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === "ENOENT") throw error;
        throw error;
      }
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        throw new LedgerFormatError("invalid-json", "backup is not valid JSON; ledger left untouched");
      }
      parsed = parseLedgerV3(value);
    } else {
      throw new LedgerFormatError("invalid-ledger", "backup must be a .bak.json or .bak.sqlite file");
    }
    const now = this.#now();
    const restored = { ...structuredClone(parsed), revision: before.revision + 1 } as TaskLedgerV3;
    if (restored.settings === undefined) restored.settings = {};
    pauseRestoredWork(restored);
    this.#createBackup(before.revision, "restore", now);
    this.#lastBackupAt = now;
    writeLedgerToDatabase(this.#db!, restored, { replace: true, reason: "backup.restore", changedAt: now, ledgerChanged: true });
    this.#state = restored;
    this.#taskById = new Map(restored.tasks.map((task) => [task.id, task]));
    this.#order = restored.tasks.map((task) => task.id);
    this.#indexById = new Map(this.#order.map((id, index) => [id, index]));
    this.#emit(restored);
    return restored;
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
