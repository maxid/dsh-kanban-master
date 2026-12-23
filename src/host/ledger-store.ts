/**
 * Durable v3 ledger store (INT-201).
 *
 * The only public write path is `mutate`: it serializes all mutations, makes a
 * clone of the current ledger for the mutator, validates the result, backs up
 * the previous file and atomically replaces the ledger (temp file + fsync +
 * rename + directory fsync). A failed mutation or a failed write leaves both
 * the in-memory snapshot and the on-disk ledger unchanged.
 *
 * One host process is the single writer. The in-process queue plus the atomic
 * replacement is the equivalent single-writer coordination for that model;
 * a second host process must not open the same file (DSH runs one host).
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pauseRestoredWork } from "./group-selection.js";

import type { TaskV3 } from "../shared/task-v3.js";
import {
  LedgerFormatError,
  createEmptyLedgerV3,
  parseLedgerV3,
  type TaskLedgerV3,
} from "../shared/ledger-v3.js";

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

export function ledgerMetaFingerprint(ledger: TaskLedgerV3): string {
  const rest: Record<string, unknown> = { ...ledger };
  delete rest.tasks;
  delete rest.revision;
  const settings = rest.settings;
  if (typeof settings === "object" && settings !== null && !Array.isArray(settings) && Object.keys(settings).length === 0) {
    delete rest.settings;
  }
  return JSON.stringify(rest);
}

function diffLedgerChanges(before: TaskLedgerV3, next: TaskLedgerV3, reason: string, changedAt: number): LedgerChange {
  const beforeById = new Map<string, string>();
  for (const task of before.tasks) beforeById.set(task.id, JSON.stringify(task));
  const seen = new Set<string>();
  const upserted: string[] = [];
  for (const task of next.tasks) {
    seen.add(task.id);
    if (beforeById.get(task.id) !== JSON.stringify(task)) upserted.push(task.id);
  }
  const deleted = before.tasks.filter((task) => !seen.has(task.id)).map((task) => task.id);
  return {
    revision: next.revision,
    reason,
    changedAt,
    upserted,
    deleted,
    ledgerChanged: ledgerMetaFingerprint(before) !== ledgerMetaFingerprint(next),
  };
}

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
  mutateTask<T>(
    taskId: string,
    ifVersion: number,
    reason: string,
    mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>,
  ): Promise<LedgerMutation<T>>;
  listBackups(): Promise<string[]>;
  restoreBackup(backupFile: string): Promise<TaskLedgerV3>;
  changesSince(since: number): LedgerChange[];
  close?(): void;
}

export class LedgerVersionConflictError extends Error {
  readonly code = "revision-conflict";
  readonly taskId: string;
  readonly expected: number;
  readonly actual: number;
  constructor(taskId: string, expected: number, actual: number) {
    super(`task ${taskId} version conflict: expected ${String(expected)}, current ${String(actual)}`);
    this.name = "LedgerVersionConflictError";
    this.taskId = taskId;
    this.expected = expected;
    this.actual = actual;
  }
}

export class LedgerTaskNotFoundError extends Error {
  readonly code = "not-found";
  readonly taskId: string;
  constructor(taskId: string) {
    super(`task ${taskId} not found`);
    this.name = "LedgerTaskNotFoundError";
    this.taskId = taskId;
  }
}

/** `ifVersion` uses exact equality (see ADR-0001): a stale write conflicts. */
export function assertTaskVersion(task: Pick<TaskV3, "id" | "version">, ifVersion: number): void {
  if (task.version !== ifVersion) {
    throw new LedgerVersionConflictError(task.id, ifVersion, task.version);
  }
}

let tempCounter = 0;

async function atomicWriteText(filePath: string, text: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${++tempCounter}.${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof fsp.open>> | undefined;
  try {
    handle = await fsp.open(tmp, "wx");
    await handle.writeFile(text, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fsp.rename(tmp, filePath);
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => {});
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  // Best-effort directory sync (not supported on every platform; the rename
  // itself is atomic on POSIX and Windows).
  try {
    const directory = await fsp.open(dir, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  } catch { /* platform without directory fsync */ }
}

function safeTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, "-");
}

export class LedgerStore {
  readonly filePath: string;
  readonly backupDir: string;
  readonly #now: () => number;
  readonly #maxBackups: number;
  #state: TaskLedgerV3 | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #listeners = new Set<LedgerListener>();
  #changes: LedgerChange[] = [];

  constructor(options: LedgerStoreOptions) {
    if (!options?.filePath) throw new Error("LedgerStore requires a filePath");
    this.filePath = options.filePath;
    this.backupDir = options.backupDir ?? path.join(path.dirname(options.filePath), "backups");
    this.#now = options.now ?? (() => Date.now());
    this.#maxBackups = options.maxBackups ?? 8;
  }

  /** Load the ledger from disk. ENOENT yields an empty v3 ledger. */
  async load(): Promise<TaskLedgerV3> {
    if (this.#state !== undefined) return this.#state;
    let text: string;
    try {
      text = await fsp.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        this.#state = createEmptyLedgerV3();
        return this.#state;
      }
      throw new LedgerFormatError("unreadable", `cannot read ledger: ${(error as NodeJS.ErrnoException)?.code ?? String(error)}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new LedgerFormatError("invalid-json", "ledger is not valid JSON; original file left untouched");
    }
    this.#state = parseLedgerV3(parsed);
    return this.#state;
  }

  /** The current in-memory snapshot (do not mutate it in place). */
  get snapshot(): TaskLedgerV3 {
    if (this.#state === undefined) throw new Error("ledger not loaded; call load() first");
    return this.#state;
  }

  /** Subscribe to committed snapshot changes (used by the SSE layer later). */
  subscribe(listener: LedgerListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(ledger: TaskLedgerV3): void {
    for (const listener of [...this.#listeners]) {
      try { listener(ledger); } catch { /* a listener must not break the writer */ }
    }
  }

  /** Run one mutation in the single serialized write lane. */
  mutate<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<LedgerMutation<T>> {
    const run = this.#queue.then(() => this.#commit(reason, mutator));
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async #commit<T>(reason: string, mutator: (draft: TaskLedgerV3) => T | Promise<T>): Promise<LedgerMutation<T>> {
    const before = await this.load();
    const draft = structuredClone(before);
    const result = await mutator(draft);
    const next = parseLedgerV3({ ...draft, revision: before.revision + 1 });
    const changedAt = this.#now();
    const change = diffLedgerChanges(before, next, reason, changedAt);
    await this.#writeBackup(before, reason);
    await atomicWriteText(this.filePath, JSON.stringify(next, null, 2) + "\n");
    this.#state = next;
    this.#changes.push(change);
    if (this.#changes.length > 10_000) this.#changes.splice(0, this.#changes.length - 10_000);
    this.#emit(next);
    return { result, revision: next.revision };
  }

  changesSince(since: number): LedgerChange[] {
    return this.#changes.filter((change) => change.revision > since);
  }

  /**
   * Mutate one task under `ifVersion`. A missing task or a stale version rejects
   * before any write; callers can map `revision-conflict` to HTTP 409.
   */
  mutateTask<T>(
    taskId: string,
    ifVersion: number,
    reason: string,
    mutator: (task: TaskV3, ledger: TaskLedgerV3) => T | Promise<T>,
  ): Promise<LedgerMutation<T>> {
    return this.mutate(reason, async (draft) => {
      const task = draft.tasks.find((candidate) => candidate.id === taskId);
      if (task === undefined) throw new LedgerTaskNotFoundError(taskId);
      assertTaskVersion(task, ifVersion);
      return mutator(task, draft);
    });
  }

  /** All backup files, oldest first. */
  async listBackups(): Promise<string[]> {
    try {
      const names = await fsp.readdir(this.backupDir);
      return names.filter((name) => name.endsWith(".bak.json")).sort().map((name) => path.join(this.backupDir, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
      throw error;
    }
  }

  /**
   * Restore a previous validated ledger from a backup file. The current file
   * is backed up first and the restored ledger gets a fresh revision.
   */
  async restoreBackup(backupFile: string): Promise<TaskLedgerV3> {
    const run = this.#queue.then(async () => {
      const before = await this.load();
      if (before.tasks.some((task) => task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))) {
        throw new LedgerFormatError("execution-active", "请先停止正在排队或执行的任务，再恢复备份");
      }
      const parsed = parseLedgerV3(JSON.parse(await fsp.readFile(backupFile, "utf8")));
      const restored: TaskLedgerV3 = { ...structuredClone(parsed), revision: before.revision + 1 };
      pauseRestoredWork(restored);
      await this.#writeBackup(before, "restore");
      await atomicWriteText(this.filePath, JSON.stringify(restored, null, 2) + "\n");
      this.#state = restored;
      this.#changes = [];
      this.#emit(restored);
      return restored;
    });
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async #writeBackup(previous: TaskLedgerV3, reason: string): Promise<void> {
    let raw: string;
    try {
      raw = await fsp.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return;
      throw error;
    }
    await fsp.mkdir(this.backupDir, { recursive: true });
    const name = `${path.basename(this.filePath)}.${String(previous.revision).padStart(10, "0")}.${safeTimestamp(this.#now())}.${reason.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40)}.bak.json`;
    await atomicWriteText(path.join(this.backupDir, name), raw);
    const backups = await this.listBackups();
    for (const old of backups.slice(0, Math.max(0, backups.length - this.#maxBackups))) {
      await fsp.rm(old, { force: true }).catch(() => {});
    }
  }
}

/** Default ledger path under a resolved DSH home. */
export function defaultLedgerPath(dshHome: string): string {
  return path.join(dshHome, "dsh-kanban-master.json");
}

