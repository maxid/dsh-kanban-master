/**
 * One-time v3 JSON → SQLite migration and the reverse rollback/export path.
 *
 * Migration always validates the legacy JSON first, writes into a temporary
 * SQLite file, verifies the read-back ledger, and only then renames it into
 * place. The original JSON stays byte-for-byte untouched and a timestamped
 * .bak.json copy plus a .migrated.json marker are written.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";

import {
  LedgerFormatError,
  parseLedgerV3,
  type TaskLedgerV3,
} from "../shared/ledger-v3.js";
import {
  SQLITE_SCHEMA_SQL,
  configureSqlite,
  readLedgerFromDatabase,
  writeLedgerToDatabase,
} from "./sqlite-format.js";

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

let tempCounter = 0;

export function defaultSqlitePath(dshHome: string): string {
  return path.join(dshHome, "dsh-kanban-master.sqlite");
}

export function migrationMarkerPath(jsonPath: string): string {
  return `${jsonPath}.migrated.json`;
}

function safeTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, "-");
}

async function atomicWrite(filePath: string, data: string | Buffer): Promise<void> {
  const dir = path.dirname(filePath);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${++tempCounter}.${crypto.randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof fsp.open>> | undefined;
  try {
    handle = await fsp.open(tmp, "wx");
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fsp.rename(tmp, filePath);
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => {});
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  try {
    const directory = await fsp.open(dir, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  } catch { /* platform without directory fsync */ }
}

function readMeta(db: DatabaseSync): Map<string, string> {
  const rows = db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
  return new Map(rows.map((row) => [row.key, row.value]));
}

async function readLegacyLedger(jsonPath: string): Promise<{ ledger: TaskLedgerV3; text: string; sha256: string }> {
  let bytes: Buffer;
  try {
    bytes = await fsp.readFile(jsonPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code ?? String(error);
    throw new LedgerFormatError("unreadable", `cannot read ledger: ${code}`);
  }
  const text = bytes.toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LedgerFormatError("invalid-json", "ledger is not valid JSON; original file left untouched");
  }
  const ledger = parseLedgerV3(parsed);
  return { ledger, text, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}

/**
 * Import a v3 JSON ledger into a new SQLite database.
 * Idempotent when the existing DB was migrated from the same JSON bytes.
 */
export async function migrateJsonLedgerToSqlite(options: SqliteMigrationOptions): Promise<SqliteMigrationResult> {
  const jsonPath = path.resolve(options.jsonPath);
  const sqlitePath = path.resolve(options.sqlitePath);
  const backupDir = options.backupDir ?? path.join(path.dirname(sqlitePath), "backups");
  const now = options.now ?? (() => Date.now());
  const markerPath = migrationMarkerPath(jsonPath);
  const { ledger, text, sha256 } = await readLegacyLedger(jsonPath);

  if (fs.existsSync(sqlitePath)) {
    if (fs.statSync(sqlitePath).size === 0) {
      await fsp.rm(sqlitePath, { force: true });
    } else {
      let db: DatabaseSync | undefined;
      try {
        db = new DatabaseSync(sqlitePath, { readOnly: true });
        const meta = readMeta(db);
        const existing = readLedgerFromDatabase(db);
        if (existing !== undefined) {
          if (meta.get("migration_source_sha256") === sha256) {
            return {
              migrated: false,
              alreadyMigrated: true,
              jsonPath,
              sqlitePath,
              backupPath: meta.get("migration_backup_path") ?? "",
              markerPath,
              revision: existing.revision,
              taskCount: existing.tasks.length,
              sha256,
            };
          }
          throw new LedgerFormatError("migration-conflict", "SQLite ledger already exists and was not migrated from this JSON source");
        }
      } catch (error) {
        if (error instanceof LedgerFormatError) throw error;
        throw new LedgerFormatError("migration-conflict", `SQLite ledger already exists: ${String((error as Error)?.message ?? error)}`);
      } finally {
        try { db?.close(); } catch { /* ignore */ }
      }
      throw new LedgerFormatError("migration-conflict", "SQLite ledger already exists and is not initialized");
    }
  }

  const revision = ledger.revision;
  const taskCount = ledger.tasks.length;
  await fsp.mkdir(backupDir, { recursive: true });
  const backupPath = path.join(
    backupDir,
    `${path.basename(jsonPath)}.${String(revision).padStart(10, "0")}.${safeTimestamp(now())}.pre-sqlite.bak.json`,
  );
  await atomicWrite(backupPath, text);

  const dir = path.dirname(sqlitePath);
  await fsp.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `.${path.basename(sqlitePath)}.${process.pid}.${++tempCounter}.${crypto.randomUUID()}.migrating.tmp`);
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(tempPath);
    configureSqlite(db, "FULL");
    db.exec(SQLITE_SCHEMA_SQL);
    writeLedgerToDatabase(db, ledger, {
      reason: "migration:json-v3",
      changedAt: now(),
      extraMeta: {
        migration_source: jsonPath,
        migration_source_sha256: sha256,
        migration_backup_path: backupPath,
        migration_migrated_at: new Date(now()).toISOString(),
      },
    });
    const readBack = readLedgerFromDatabase(db);
    if (readBack === undefined || !isDeepStrictEqual(readBack, ledger)) {
      throw new LedgerFormatError("invalid-ledger", "SQLite migration verification failed: ledger differs after import");
    }
    if (readBack.tasks.length !== taskCount || readBack.revision !== revision) {
      throw new LedgerFormatError("invalid-ledger", "SQLite migration verification failed: revision or task count mismatch");
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    db = undefined;
    await fsp.rm(tempPath + "-wal", { force: true });
    await fsp.rm(tempPath + "-shm", { force: true });
    if (fs.existsSync(sqlitePath)) {
      throw new LedgerFormatError("migration-conflict", "SQLite ledger appeared during migration; original JSON left untouched");
    }
    await fsp.rename(tempPath, sqlitePath);
    const marker = {
      migratedAt: new Date(now()).toISOString(),
      jsonPath,
      sqlitePath,
      backupPath,
      revision,
      taskCount,
      sha256,
    };
    await atomicWrite(markerPath, JSON.stringify(marker, null, 2) + "\n");
    return {
      migrated: true,
      alreadyMigrated: false,
      jsonPath,
      sqlitePath,
      backupPath,
      markerPath,
      revision,
      taskCount,
      sha256,
    };
  } catch (error) {
    try { db?.close(); } catch { /* ignore */ }
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    await fsp.rm(tempPath + "-wal", { force: true }).catch(() => {});
    await fsp.rm(tempPath + "-shm", { force: true }).catch(() => {});
    throw error;
  }
}

/** Export SQLite state back to v3 JSON and (for rollback) remove SQLite files after verification. */
export async function rollbackSqliteToJson(options: RollbackSqliteOptions): Promise<RollbackSqliteResult> {
  const sqlitePath = path.resolve(options.sqlitePath);
  const now = options.now ?? (() => Date.now());
  if (!fs.existsSync(sqlitePath)) {
    throw new LedgerFormatError("not-found", `SQLite ledger not found: ${sqlitePath}`);
  }
  let db: DatabaseSync | undefined;
  let ledger: TaskLedgerV3 | undefined;
  try {
    db = new DatabaseSync(sqlitePath, { readOnly: true });
    ledger = readLedgerFromDatabase(db);
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
  if (ledger === undefined) throw new LedgerFormatError("invalid-ledger", "SQLite ledger has no committed revision");
  const ledgerJson = JSON.stringify(ledger, null, 2) + "\n";

  if (options.out !== undefined) {
    const out = path.resolve(options.out);
    await atomicWrite(out, ledgerJson);
    const verified = parseLedgerV3(JSON.parse(await fsp.readFile(out, "utf8")));
    if (!isDeepStrictEqual(verified, ledger)) {
      throw new LedgerFormatError("invalid-ledger", "JSON export verification failed");
    }
    return {
      ok: true,
      out,
      revision: ledger.revision,
      taskCount: ledger.tasks.length,
      sqlitePath,
      backupPath: null,
      removedSqlite: false,
    };
  }

  if (options.jsonPath === undefined) throw new LedgerFormatError("invalid-input", "jsonPath or out is required");
  const jsonPath = path.resolve(options.jsonPath);
  const backupDir = options.backupDir ?? path.join(path.dirname(jsonPath), "backups");
  let backupPath: string | null = null;
  try {
    const existing = await fsp.readFile(jsonPath);
    await fsp.mkdir(backupDir, { recursive: true });
    backupPath = path.join(
      backupDir,
      `${path.basename(jsonPath)}.${String(ledger.revision).padStart(10, "0")}.${safeTimestamp(now())}.pre-rollback.bak.json`,
    );
    await atomicWrite(backupPath, existing);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  }

  await atomicWrite(jsonPath, ledgerJson);
  const verified = parseLedgerV3(JSON.parse(await fsp.readFile(jsonPath, "utf8")));
  if (!isDeepStrictEqual(verified, ledger)) {
    throw new LedgerFormatError("invalid-ledger", "JSON rollback verification failed; SQLite files were left in place");
  }
  await Promise.all([
    fsp.rm(sqlitePath, { force: true }),
    fsp.rm(sqlitePath + "-wal", { force: true }),
    fsp.rm(sqlitePath + "-shm", { force: true }),
    fsp.rm(migrationMarkerPath(jsonPath), { force: true }),
  ]);
  return {
    ok: true,
    out: jsonPath,
    revision: ledger.revision,
    taskCount: ledger.tasks.length,
    sqlitePath,
    backupPath,
    removedSqlite: true,
  };
}
