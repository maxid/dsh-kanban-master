/**
 * Unified ledger v3 — the single durable source of truth for dsh-kanban-master.
 *
 * The ledger keeps all top-level sections from both legacy plugins (tasks,
 * projects, ideas, settings, scan state, review ledgers, …) but its `tasks`
 * are Task v3 records and its version is always `schemaVersion: 3`.
 * This module owns structural validation; persistence/atomicity lives in
 * `src/host/ledger-store.ts`.
 */
import { type TaskV3 } from "./task-v3.js";
export declare const LEDGER_SCHEMA_VERSION: 3;
export interface TaskLedgerV3 {
    schemaVersion: typeof LEDGER_SCHEMA_VERSION;
    revision: number;
    tasks: TaskV3[];
    savedAt?: string | number | null;
    settings?: Record<string, unknown>;
    projects?: unknown[];
    ideas?: unknown[];
    usage?: unknown;
    scan?: unknown;
    scanHistory?: unknown[];
    workspaces?: unknown[];
    activity?: unknown[];
    ignoredSessions?: unknown[];
    suppressedSessions?: unknown[];
    reviewSeen?: Record<string, unknown>;
    reviewDeferred?: Record<string, unknown>;
    deletedLog?: unknown[];
    recovery?: unknown[];
    localSources?: unknown[];
    externalImportExclusions?: unknown[];
    externalSync?: Record<string, unknown>;
    legacy?: Record<string, unknown>;
    [key: string]: unknown;
}
/** Typed structural problems, preserved through the storage layer's rejections. */
export declare class LedgerFormatError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export declare function createEmptyLedgerV3(): TaskLedgerV3;
/** Structural checks for the required Task v3 fields (schema's `required` list). */
export declare function validateTaskV3Record(value: unknown, where: string): asserts value is TaskV3;
/** Validate an arbitrary parsed JSON value as a v3 ledger. */
export declare function parseLedgerV3(value: unknown): TaskLedgerV3;
