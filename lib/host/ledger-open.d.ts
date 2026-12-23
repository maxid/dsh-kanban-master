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
export declare function openLedgerStore(options: OpenLedgerStoreOptions): SqliteLedgerStore;
