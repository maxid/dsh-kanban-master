/**
 * Unified ledger v3 — the single durable source of truth for dsh-kanban-master.
 *
 * The ledger keeps all top-level sections from both legacy plugins (tasks,
 * projects, ideas, settings, scan state, review ledgers, …) but its `tasks`
 * are Task v3 records and its version is always `schemaVersion: 3`.
 * This module owns structural validation; persistence/atomicity lives in
 * `src/host/ledger-store.ts`.
 */
import { TASK_ORIGINS, TASK_PRIORITIES, TASK_STATUSES, } from "./task-v3.js";
export const LEDGER_SCHEMA_VERSION = 3;
/** Typed structural problems, preserved through the storage layer's rejections. */
export class LedgerFormatError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "LedgerFormatError";
        this.code = code;
    }
}
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
export function createEmptyLedgerV3() {
    return { schemaVersion: LEDGER_SCHEMA_VERSION, revision: 0, tasks: [] };
}
/** Structural checks for the required Task v3 fields (schema's `required` list). */
export function validateTaskV3Record(value, where) {
    if (!isRecord(value))
        throw new LedgerFormatError("invalid-ledger", `${where} must be an object`);
    const fail = (field, why) => {
        throw new LedgerFormatError("invalid-ledger", `${where}.${field} ${why}`);
    };
    if (value.schemaVersion !== 3)
        fail("schemaVersion", "must be 3");
    if (typeof value.id !== "string" || value.id.length === 0)
        fail("id", "must be a non-empty string");
    for (const field of ["title", "description", "prompt", "workspaceId"]) {
        if (typeof value[field] !== "string")
            fail(field, "must be a string");
    }
    if (!TASK_STATUSES.includes(value.status))
        fail("status", "is not a Task v3 status");
    if (typeof value.blocked !== "boolean")
        fail("blocked", "must be a boolean");
    if (!TASK_PRIORITIES.includes(value.priority))
        fail("priority", "must be P0–P3");
    if (!Array.isArray(value.tags) || value.tags.some((x) => typeof x !== "string"))
        fail("tags", "must be a string array");
    if (!TASK_ORIGINS.includes(value.origin))
        fail("origin", "is not a Task v3 origin");
    if (!Array.isArray(value.lockedFields))
        fail("lockedFields", "must be an array");
    if (!Array.isArray(value.comments))
        fail("comments", "must be an array");
    if (!Array.isArray(value.executions))
        fail("executions", "must be an array");
    if (typeof value.version !== "number" || !Number.isInteger(value.version) || value.version < 1) {
        fail("version", "must be an integer >= 1");
    }
    if (!isFiniteNumber(value.createdAt))
        fail("createdAt", "must be a finite number");
    if (!isFiniteNumber(value.updatedAt))
        fail("updatedAt", "must be a finite number");
}
/** Validate an arbitrary parsed JSON value as a v3 ledger. */
export function parseLedgerV3(value) {
    if (!isRecord(value))
        throw new LedgerFormatError("invalid-ledger", "ledger must be an object");
    if (value.schemaVersion !== LEDGER_SCHEMA_VERSION) {
        throw new LedgerFormatError("unsupported-schema", `unsupported ledger schemaVersion ${JSON.stringify(value.schemaVersion)}; this build reads v3 only`);
    }
    if (!Number.isInteger(value.revision) || value.revision < 0) {
        throw new LedgerFormatError("invalid-ledger", "ledger revision must be a non-negative integer");
    }
    if (!Array.isArray(value.tasks))
        throw new LedgerFormatError("invalid-ledger", "ledger tasks must be an array");
    const ids = new Set();
    for (let index = 0; index < value.tasks.length; index += 1) {
        const task = value.tasks[index];
        validateTaskV3Record(task, `tasks[${index}]`);
        if (ids.has(task.id))
            throw new LedgerFormatError("invalid-ledger", `duplicate task id: ${task.id}`);
        ids.add(task.id);
    }
    value.settings ??= {};
    if (!isRecord(value.settings)) {
        throw new LedgerFormatError("invalid-ledger", "ledger settings must be an object");
    }
    return value;
}
//# sourceMappingURL=ledger-v3.js.map