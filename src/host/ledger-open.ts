import path from "node:path";

import { defaultLedgerPath } from "./ledger-store.js";
import { defaultSqlitePath } from "./sqlite-migration.js";
import { SqliteLedgerStore } from "./sqlite-ledger-store.js";

export interface OpenLedgerStoreOptions {
  dshHome: string;
  jsonPath?: string;
  sqlitePath?: string;
  backupDir?: string;
  now?: () => number;
  maxBackups?: number;
  backupIntervalMs?: number;
}

/** Open the production SQLite ledger; existing v3 JSON is migrated on first load. */
export function openLedgerStore(options: OpenLedgerStoreOptions): SqliteLedgerStore {
  const dshHome = options.dshHome;
  const jsonPath = options.jsonPath ?? defaultLedgerPath(dshHome);
  return new SqliteLedgerStore({
    filePath: options.sqlitePath ?? defaultSqlitePath(dshHome),
    jsonPath,
    backupDir: options.backupDir ?? path.join(dshHome, "backups"),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.maxBackups !== undefined ? { maxBackups: options.maxBackups } : {}),
    ...(options.backupIntervalMs !== undefined ? { backupIntervalMs: options.backupIntervalMs } : {}),
  });
}
