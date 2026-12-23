import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pauseRestoredWork } from "./group-selection.js";
import { LedgerFormatError, createEmptyLedgerV3, parseLedgerV3, } from "../shared/ledger-v3.js";
export function ledgerMetaFingerprint(ledger) {
    const rest = { ...ledger };
    delete rest.tasks;
    delete rest.revision;
    const settings = rest.settings;
    if (typeof settings === "object" && settings !== null && !Array.isArray(settings) && Object.keys(settings).length === 0) {
        delete rest.settings;
    }
    return JSON.stringify(rest);
}
function diffLedgerChanges(before, next, reason, changedAt) {
    const beforeById = new Map();
    for (const task of before.tasks)
        beforeById.set(task.id, JSON.stringify(task));
    const seen = new Set();
    const upserted = [];
    for (const task of next.tasks) {
        seen.add(task.id);
        if (beforeById.get(task.id) !== JSON.stringify(task))
            upserted.push(task.id);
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
export class LedgerVersionConflictError extends Error {
    code = "revision-conflict";
    taskId;
    expected;
    actual;
    constructor(taskId, expected, actual) {
        super(`task ${taskId} version conflict: expected ${String(expected)}, current ${String(actual)}`);
        this.name = "LedgerVersionConflictError";
        this.taskId = taskId;
        this.expected = expected;
        this.actual = actual;
    }
}
export class LedgerTaskNotFoundError extends Error {
    code = "not-found";
    taskId;
    constructor(taskId) {
        super(`task ${taskId} not found`);
        this.name = "LedgerTaskNotFoundError";
        this.taskId = taskId;
    }
}
/** `ifVersion` uses exact equality (see ADR-0001): a stale write conflicts. */
export function assertTaskVersion(task, ifVersion) {
    if (task.version !== ifVersion) {
        throw new LedgerVersionConflictError(task.id, ifVersion, task.version);
    }
}
let tempCounter = 0;
async function atomicWriteText(filePath, text) {
    const dir = path.dirname(filePath);
    await fsp.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${++tempCounter}.${randomUUID()}.tmp`);
    let handle;
    try {
        handle = await fsp.open(tmp, "wx");
        await handle.writeFile(text, "utf8");
        await handle.sync();
        await handle.close();
        handle = undefined;
        await fsp.rename(tmp, filePath);
    }
    catch (error) {
        if (handle !== undefined)
            await handle.close().catch(() => { });
        await fsp.rm(tmp, { force: true }).catch(() => { });
        throw error;
    }
    // Best-effort directory sync (not supported on every platform; the rename
    // itself is atomic on POSIX and Windows).
    try {
        const directory = await fsp.open(dir, "r");
        try {
            await directory.sync();
        }
        finally {
            await directory.close();
        }
    }
    catch { /* platform without directory fsync */ }
}
function safeTimestamp(ms) {
    return new Date(ms).toISOString().replace(/[:.]/g, "-");
}
export class LedgerStore {
    filePath;
    backupDir;
    #now;
    #maxBackups;
    #state;
    #queue = Promise.resolve();
    #listeners = new Set();
    #changes = [];
    constructor(options) {
        if (!options?.filePath)
            throw new Error("LedgerStore requires a filePath");
        this.filePath = options.filePath;
        this.backupDir = options.backupDir ?? path.join(path.dirname(options.filePath), "backups");
        this.#now = options.now ?? (() => Date.now());
        this.#maxBackups = options.maxBackups ?? 8;
    }
    /** Load the ledger from disk. ENOENT yields an empty v3 ledger. */
    async load() {
        if (this.#state !== undefined)
            return this.#state;
        let text;
        try {
            text = await fsp.readFile(this.filePath, "utf8");
        }
        catch (error) {
            if (error?.code === "ENOENT") {
                this.#state = createEmptyLedgerV3();
                return this.#state;
            }
            throw new LedgerFormatError("unreadable", `cannot read ledger: ${error?.code ?? String(error)}`);
        }
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            throw new LedgerFormatError("invalid-json", "ledger is not valid JSON; original file left untouched");
        }
        this.#state = parseLedgerV3(parsed);
        return this.#state;
    }
    /** The current in-memory snapshot (do not mutate it in place). */
    get snapshot() {
        if (this.#state === undefined)
            throw new Error("ledger not loaded; call load() first");
        return this.#state;
    }
    /** Subscribe to committed snapshot changes (used by the SSE layer later). */
    subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }
    #emit(ledger) {
        for (const listener of [...this.#listeners]) {
            try {
                listener(ledger);
            }
            catch { /* a listener must not break the writer */ }
        }
    }
    /** Run one mutation in the single serialized write lane. */
    mutate(reason, mutator) {
        const run = this.#queue.then(() => this.#commit(reason, mutator));
        this.#queue = run.then(() => undefined, () => undefined);
        return run;
    }
    async #commit(reason, mutator) {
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
        if (this.#changes.length > 10_000)
            this.#changes.splice(0, this.#changes.length - 10_000);
        this.#emit(next);
        return { result, revision: next.revision };
    }
    changesSince(since) {
        return this.#changes.filter((change) => change.revision > since);
    }
    /**
     * Mutate one task under `ifVersion`. A missing task or a stale version rejects
     * before any write; callers can map `revision-conflict` to HTTP 409.
     */
    mutateTask(taskId, ifVersion, reason, mutator) {
        return this.mutate(reason, async (draft) => {
            const task = draft.tasks.find((candidate) => candidate.id === taskId);
            if (task === undefined)
                throw new LedgerTaskNotFoundError(taskId);
            assertTaskVersion(task, ifVersion);
            return mutator(task, draft);
        });
    }
    /** All backup files, oldest first. */
    async listBackups() {
        try {
            const names = await fsp.readdir(this.backupDir);
            return names.filter((name) => name.endsWith(".bak.json")).sort().map((name) => path.join(this.backupDir, name));
        }
        catch (error) {
            if (error?.code === "ENOENT")
                return [];
            throw error;
        }
    }
    /**
     * Restore a previous validated ledger from a backup file. The current file
     * is backed up first and the restored ledger gets a fresh revision.
     */
    async restoreBackup(backupFile) {
        const run = this.#queue.then(async () => {
            const before = await this.load();
            if (before.tasks.some((task) => task.executions.some((run) => run.outcome === "queued" || run.outcome === "running"))) {
                throw new LedgerFormatError("execution-active", "请先停止正在排队或执行的任务，再恢复备份");
            }
            const parsed = parseLedgerV3(JSON.parse(await fsp.readFile(backupFile, "utf8")));
            const restored = { ...structuredClone(parsed), revision: before.revision + 1 };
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
    async #writeBackup(previous, reason) {
        let raw;
        try {
            raw = await fsp.readFile(this.filePath, "utf8");
        }
        catch (error) {
            if (error?.code === "ENOENT")
                return;
            throw error;
        }
        await fsp.mkdir(this.backupDir, { recursive: true });
        const name = `${path.basename(this.filePath)}.${String(previous.revision).padStart(10, "0")}.${safeTimestamp(this.#now())}.${reason.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40)}.bak.json`;
        await atomicWriteText(path.join(this.backupDir, name), raw);
        const backups = await this.listBackups();
        for (const old of backups.slice(0, Math.max(0, backups.length - this.#maxBackups))) {
            await fsp.rm(old, { force: true }).catch(() => { });
        }
    }
}
/** Default ledger path under a resolved DSH home. */
export function defaultLedgerPath(dshHome) {
    return path.join(dshHome, "dsh-kanban-master.json");
}
//# sourceMappingURL=ledger-store.js.map