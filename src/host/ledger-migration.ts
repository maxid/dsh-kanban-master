/**
 * INT-202: one-shot legacy → unified v3 ledger migration.
 *
 * Reads Super Kanban `state.json` (v2) and dsh-taskboard `dsh-taskboard.json`
 * (schemaVersion 1), builds a deterministic Task v3 ledger and can apply it
 * with pre-migration backups, a manifest/journal and byte-identical rollback.
 * Dry-run is read-only: it never writes into the DSH home.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

import { TASK_STATUSES, TASK_PRIORITIES, TASK_ORIGINS, URGENCY_TO_PRIORITY } from "../shared/task-v3.js";
import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import { parseLedgerV3 } from "../shared/ledger-v3.js";
import { migrateSuperKanbanTask, migrateTaskboardTask } from "../shared/legacy-migration.js";
import { LedgerStore } from "./ledger-store.js";

type Json = Record<string, any>;
const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface MigrationIssue {
  code: string;
  severity: "error" | "warning";
  message: string;
  source?: "super-kanban" | "dsh-taskboard" | "ledger";
  taskId?: string;
}
export interface MigrationReport {
  counts: {
    superKanban: number;
    dshTaskboard: number;
    unified: number;
    status: Record<string, number>;
    priority: Record<string, number>;
    origin: Record<string, number>;
  };
  issues: MigrationIssue[];
  dedupeCandidates: Array<{
    titleKey: string;
    title: string;
    tasks: Array<{ source: "super-kanban" | "dsh-taskboard"; id: string }>;
  }>;
}
export interface MigrationPlanResult {
  ok: boolean;
  ledger?: TaskLedgerV3;
  report: MigrationReport;
}

export interface MigrationPaths {
  dshHome: string;
  superKanbanState: string;
  taskboardLedger: string;
  targetLedger: string;
  workDir: string;
  manifest: string;
  backupsDir: string;
}

export function migrationPaths(dshHome: string): MigrationPaths {
  const workDir = path.join(dshHome, "storages", "dsh-kanban-master", "migration");
  return {
    dshHome,
    superKanbanState: path.join(dshHome, "storages", "super-kanban", "state.json"),
    taskboardLedger: path.join(dshHome, "dsh-taskboard.json"),
    targetLedger: path.join(dshHome, "dsh-kanban-master.json"),
    workDir,
    manifest: path.join(workDir, "manifest.json"),
    backupsDir: path.join(workDir, "backups"),
  };
}

const SK_TOP_KNOWN = new Set([
  "version", "savedAt", "tasks", "settings", "projects", "ideas", "usage",
  "scan", "scanHistory", "workspaces", "activity", "ignoredSessions",
  "suppressedSessions", "reviewSeen", "reviewDeferred", "deletedLog",
  "recovery", "localSources", "externalImportExclusions",
]);
const TB_TOP_KNOWN = new Set(["schemaVersion", "revision", "tasks", "settings", "externalSync"]);
const SK_TASK_STATUSES = new Set(["backlog", "in_progress", "blocked", "done"]);
const SK_COPY_SECTIONS = [
  "savedAt", "projects", "ideas", "usage", "scan", "scanHistory", "workspaces",
  "activity", "ignoredSessions", "suppressedSessions", "reviewSeen",
  "reviewDeferred", "deletedLog", "recovery", "localSources",
  "externalImportExclusions",
];

const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
const normalizeTitle = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, " ");

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

function emptyReport(): MigrationReport {
  return {
    counts: { superKanban: 0, dshTaskboard: 0, unified: 0, status: {}, priority: {}, origin: {} },
    issues: [],
    dedupeCandidates: [],
  };
}

/** Pure migration plan: no filesystem writes. */
export function planMigration(skDoc: unknown, tbDoc: unknown): MigrationPlanResult {
  const report = emptyReport();
  const addIssue = (issue: MigrationIssue): void => { report.issues.push(issue); };
  const error = (code: string, message: string, extra: Partial<MigrationIssue> = {}): void =>
    addIssue({ code, severity: "error", message, ...extra });
  const warning = (code: string, message: string, extra: Partial<MigrationIssue> = {}): void =>
    addIssue({ code, severity: "warning", message, ...extra });

  if (!isRecord(skDoc)) error("invalid-super-kanban-state", "Super Kanban state is not an object", { source: "super-kanban" });
  else if (skDoc.version !== 2) error("unsupported-super-kanban-version", `Super Kanban state version ${String(skDoc.version)} is not 2`, { source: "super-kanban" });
  else if (!Array.isArray(skDoc.tasks)) error("invalid-super-kanban-state", "Super Kanban state.tasks is not an array", { source: "super-kanban" });

  if (!isRecord(tbDoc)) error("invalid-taskboard-ledger", "dsh-taskboard ledger is not an object", { source: "dsh-taskboard" });
  else if (tbDoc.schemaVersion !== 1) error("unsupported-taskboard-schema", `dsh-taskboard schemaVersion ${String(tbDoc.schemaVersion)} is not 1`, { source: "dsh-taskboard" });
  else if (!Array.isArray(tbDoc.tasks)) error("invalid-taskboard-ledger", "dsh-taskboard tasks is not an array", { source: "dsh-taskboard" });

  if (report.issues.some((issue) => issue.severity === "error")) return { ok: false, report };
  const sk = skDoc as Json;
  const tb = tbDoc as Json;

  const entries: Array<{ source: "super-kanban" | "dsh-taskboard"; task: Json }> = [];
  for (const raw of sk.tasks as unknown[]) {
    if (!isRecord(raw)) { error("invalid-task", "Super Kanban task is not an object", { source: "super-kanban" }); continue; }
    const id = typeof raw.id === "string" ? raw.id : undefined;
    if (!SK_TASK_STATUSES.has(String(raw.status))) {
      warning("unknown-super-kanban-status", `Super Kanban status ${String(raw.status)} will map to backlog`, { source: "super-kanban", taskId: id });
    }
    if (!raw.workspaceId) warning("missing-workspace", "task has no workspaceId", { source: "super-kanban", taskId: id });
    entries.push({ source: "super-kanban", task: migrateSuperKanbanTask(raw) });
  }
  for (const raw of tb.tasks as unknown[]) {
    if (!isRecord(raw)) { error("invalid-task", "dsh-taskboard task is not an object", { source: "dsh-taskboard" }); continue; }
    const id = typeof raw.id === "string" ? raw.id : undefined;
    if (!TASK_STATUSES.includes(raw.status as never)) {
      error("unknown-taskboard-status", `unknown dsh-taskboard status ${JSON.stringify(raw.status)}`, { source: "dsh-taskboard", taskId: id });
    }
    if (typeof raw.urgency === "string" && !Object.hasOwn(URGENCY_TO_PRIORITY, raw.urgency)) {
      warning("unknown-urgency", `urgency ${JSON.stringify(raw.urgency)} maps to P2`, { source: "dsh-taskboard", taskId: id });
    }
    if (!raw.workspaceId) warning("missing-workspace", "task has no workspaceId", { source: "dsh-taskboard", taskId: id });
    entries.push({ source: "dsh-taskboard", task: migrateTaskboardTask(raw) });
  }

  const seenIds = new Set<string>();
  for (const entry of entries) {
    const id = entry.task.id;
    if (typeof id !== "string" || id.length === 0) {
      error("missing-task-id", "task has no valid id", { source: entry.source });
      continue;
    }
    if (seenIds.has(id)) error("duplicate-task-id", `duplicate task id across legacy sources: ${id}`, { source: entry.source, taskId: id });
    seenIds.add(id);
  }
  for (const [index, raw] of (tb.tasks as unknown[]).entries()) {
    if (!isRecord(raw) || !Array.isArray(raw.blockedBy)) continue;
    for (const blocker of raw.blockedBy) {
      if (typeof blocker === "string" && !seenIds.has(blocker)) {
        warning("orphan-blocker", `blockedBy references unknown task ${blocker}`, {
          source: "dsh-taskboard",
          taskId: typeof raw.id === "string" ? raw.id : `#${index}`,
        });
      }
    }
  }
  for (const entry of entries) {
    const unmapped = entry.task.legacy?.unmapped;
    if (isRecord(unmapped)) {
      for (const key of Object.keys(unmapped)) {
        warning("unknown-task-field", `unknown legacy task field: ${key}`, { source: entry.source, taskId: entry.task.id });
      }
    }
  }

  // Duplicate titles are only a report suggestion; never auto-merge.
  const byTitle = new Map<string, Array<{ source: "super-kanban" | "dsh-taskboard"; id: string }>>();
  for (const entry of entries) {
    const key = normalizeTitle(String(entry.task.title ?? ""));
    if (!key) continue;
    const list = byTitle.get(key) ?? [];
    list.push({ source: entry.source, id: String(entry.task.id) });
    byTitle.set(key, list);
  }
  for (const [titleKey, tasks] of byTitle) {
    if (tasks.length > 1) report.dedupeCandidates.push({ titleKey, title: String(entries.find((e) => e.task.id === tasks[0]!.id)?.task.title ?? titleKey), tasks });
  }

  const skUnknown = Object.keys(sk).filter((key) => !SK_TOP_KNOWN.has(key));
  const tbUnknown = Object.keys(tb).filter((key) => !TB_TOP_KNOWN.has(key));
  for (const key of skUnknown) warning("unknown-ledger-field", `unknown Super Kanban top-level field: ${key}`, { source: "super-kanban" });
  for (const key of tbUnknown) warning("unknown-ledger-field", `unknown dsh-taskboard top-level field: ${key}`, { source: "dsh-taskboard" });

  const tasks = entries.map((entry) => entry.task) as unknown as TaskLedgerV3["tasks"];
  const ledger: TaskLedgerV3 = {
    schemaVersion: 3,
    revision: 0,
    tasks,
    settings: {
      ...(isRecord(sk.settings) ? { superKanban: sk.settings } : {}),
      ...(isRecord(tb.settings) ? { taskboard: tb.settings } : {}),
    },
    legacy: {
      superKanbanVersion: sk.version,
      taskboardSchemaVersion: tb.schemaVersion,
      taskboardRevision: tb.revision,
      migratedBy: "dsh-kanban-master/INT-202",
    },
  };
  for (const key of SK_COPY_SECTIONS) if (sk[key] !== undefined) ledger[key] = sk[key];
  if (tb.externalSync !== undefined) ledger.externalSync = tb.externalSync;
  if (skUnknown.length > 0 || tbUnknown.length > 0) {
    ledger.legacy = {
      ...(ledger.legacy as Json),
      unmappedTopLevel: {
        superKanban: Object.fromEntries(skUnknown.map((key) => [key, sk[key]])),
        taskboard: Object.fromEntries(tbUnknown.map((key) => [key, tb[key]])),
      },
    };
  }

  report.counts = {
    superKanban: entries.filter((entry) => entry.source === "super-kanban").length,
    dshTaskboard: entries.filter((entry) => entry.source === "dsh-taskboard").length,
    unified: tasks.length,
    status: countBy(tasks.map((task) => task.status)),
    priority: countBy(tasks.map((task) => task.priority)),
    origin: countBy(tasks.map((task) => task.origin)),
  };

  if (report.issues.some((issue) => issue.severity === "error")) return { ok: false, report };
  try {
    parseLedgerV3(ledger);
  } catch (cause) {
    addIssue({ code: "invalid-v3", severity: "error", message: `built ledger failed v3 validation: ${(cause as Error).message}` });
    return { ok: false, report };
  }
  return { ok: true, ledger, report };
}

async function readTextOrIssue(filePath: string, source: MigrationIssue["source"], label: string): Promise<{ text: string } | MigrationIssue> {
  try {
    return { text: await fsp.readFile(filePath, "utf8") };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return {
      code: code === "ENOENT" ? "missing-source" : "unreadable-source",
      severity: "error",
      message: `${label} cannot be read${code === "ENOENT" ? " (missing)" : ""}`,
      source,
    };
  }
}

async function loadDocs(paths: MigrationPaths): Promise<{ skText: string; tbText: string; skDoc: unknown; tbDoc: unknown; error?: MigrationIssue }> {
  const skRead = await readTextOrIssue(paths.superKanbanState, "super-kanban", "Super Kanban state.json");
  if (!("text" in skRead)) return { skText: "", tbText: "", skDoc: undefined, tbDoc: undefined, error: skRead };
  const tbRead = await readTextOrIssue(paths.taskboardLedger, "dsh-taskboard", "dsh-taskboard.json");
  if (!("text" in tbRead)) return { skText: skRead.text, tbText: "", skDoc: undefined, tbDoc: undefined, error: tbRead };
  let skDoc: unknown;
  let tbDoc: unknown;
  try { skDoc = JSON.parse(skRead.text); } catch {
    return { skText: skRead.text, tbText: tbRead.text, skDoc: undefined, tbDoc: undefined,
      error: { code: "invalid-json", severity: "error", message: "Super Kanban state.json is not valid JSON", source: "super-kanban" } };
  }
  try { tbDoc = JSON.parse(tbRead.text); } catch {
    return { skText: skRead.text, tbText: tbRead.text, skDoc, tbDoc: undefined,
      error: { code: "invalid-json", severity: "error", message: "dsh-taskboard.json is not valid JSON", source: "dsh-taskboard" } };
  }
  return { skText: skRead.text, tbText: tbRead.text, skDoc, tbDoc };
}

/** Read both legacy ledgers and return the plan. Never writes anything. */
export async function dryRunMigration(options: { dshHome: string }): Promise<MigrationPlanResult> {
  const paths = migrationPaths(options.dshHome);
  const loaded = await loadDocs(paths);
  if (loaded.error) {
    const report = emptyReport();
    report.issues.push(loaded.error);
    return { ok: false, report };
  }
  return planMigration(loaded.skDoc, loaded.tbDoc);
}

async function writeTextAtomic(filePath: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  await fsp.writeFile(tmp, text, "utf8");
  await fsp.rename(tmp, filePath);
}

export interface MigrationManifest {
  version: 1;
  status: "prepared" | "applied" | "rolled-back";
  startedAt: string;
  appliedAt?: string;
  rolledBackAt?: string;
  sourceHashes: { superKanban: string; taskboard: string };
  backups: {
    superKanban: { file: string; sha256: string };
    taskboard: { file: string; sha256: string };
  };
  targetExisted: boolean;
  targetRevisionBefore?: number;
  count: number;
}

export interface ApplyMigrationResult extends MigrationPlanResult {
  applied: boolean;
  alreadyApplied: boolean;
  manifest?: MigrationManifest;
  targetRevision?: number;
}

const issueResult = (issue: MigrationIssue): ApplyMigrationResult => {
  const report = emptyReport();
  report.issues.push(issue);
  return { ok: false, applied: false, alreadyApplied: false, report };
};

function sameMigratedContent(existing: TaskLedgerV3, planned: TaskLedgerV3): boolean {
  const keys = new Set([...Object.keys(existing), ...Object.keys(planned)]);
  keys.delete("revision");
  for (const key of keys) {
    if (JSON.stringify((existing as Json)[key]) !== JSON.stringify((planned as Json)[key])) return false;
  }
  return true;
}

/**
 * Apply the migration. The source files are only read; before target write a
 * manifest and byte-exact backups are produced. Re-running after a full apply
 * (or after an interrupted status update) is idempotent.
 */
export async function applyMigration(options: { dshHome: string; now?: () => number }): Promise<ApplyMigrationResult> {
  const now = options.now ?? (() => Date.now());
  const paths = migrationPaths(options.dshHome);
  const loaded = await loadDocs(paths);
  if (loaded.error) return issueResult(loaded.error);
  const plan = planMigration(loaded.skDoc, loaded.tbDoc);
  if (!plan.ok || plan.ledger === undefined) return { ...plan, applied: false, alreadyApplied: false };
  const plannedLedger = plan.ledger;

  const sourceHashes = { superKanban: sha256(loaded.skText), taskboard: sha256(loaded.tbText) };
  let existing: TaskLedgerV3 | undefined;
  let targetExisted = false;
  try {
    const text = await fsp.readFile(paths.targetLedger, "utf8");
    targetExisted = true;
    try { existing = parseLedgerV3(JSON.parse(text)); } catch (cause) {
      return issueResult({ code: "target-exists", severity: "error", message: `target ledger exists but is not a valid v3 ledger: ${(cause as Error).message}` });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
  }

  let oldManifest: MigrationManifest | undefined;
  try { oldManifest = JSON.parse(await fsp.readFile(paths.manifest, "utf8")) as MigrationManifest; } catch { /* no previous run */ }
  if (oldManifest?.status === "prepared") {
    if (oldManifest.sourceHashes.superKanban !== sourceHashes.superKanban || oldManifest.sourceHashes.taskboard !== sourceHashes.taskboard) {
      return issueResult({ code: "source-changed", severity: "error", message: "sources changed since the prepared migration; refusing to resume" });
    }
  }
  if (targetExisted && existing !== undefined) {
    if (sameMigratedContent(existing, plan.ledger)) {
      let manifest = oldManifest;
      if (manifest === undefined) {
        manifest = await writeBackupsAndManifest(paths, sourceHashes, loaded, targetExisted, plan.report.counts.unified, now());
      }
      if (manifest.status !== "applied") {
        manifest = { ...manifest, status: "applied", appliedAt: new Date(now()).toISOString(), targetRevisionBefore: existing.revision };
        await writeTextAtomic(paths.manifest, JSON.stringify(manifest, null, 2) + "\n");
      }
      return { ...plan, ok: true, applied: false, alreadyApplied: true, manifest, targetRevision: existing.revision };
    }
    return issueResult({ code: "target-exists", severity: "error", message: "a different unified ledger already exists; refusing to overwrite" });
  }

  if (targetExisted) {
    return issueResult({ code: "target-exists", severity: "error", message: "target file exists but is not a readable v3 ledger; refusing to overwrite" });
  }

  const manifest = await writeBackupsAndManifest(paths, sourceHashes, loaded, targetExisted, plan.report.counts.unified, now());
  const store = new LedgerStore({ filePath: paths.targetLedger });
  await store.load();
  let targetRevision: number;
  try {
    const outcome = await store.mutate("migration:legacy-v2+v1", (draft) => {
      for (const key of Object.keys(draft)) delete (draft as Json)[key];
      Object.assign(draft, structuredClone(plannedLedger));
    });
    targetRevision = outcome.revision;
  } catch (error) {
    const report = { ...plan.report };
    report.issues.push({ code: "write-failed", severity: "error", message: `failed writing unified ledger: ${(error as Error).message}` });
    return { ok: false, report, applied: false, alreadyApplied: false, manifest };
  }
  const verify = await new LedgerStore({ filePath: paths.targetLedger }).load();
  if (verify.tasks.length !== plannedLedger.tasks.length || verify.tasks.some((task, index) => task.id !== plannedLedger.tasks[index]!.id)) {
    const report = { ...plan.report };
    report.issues.push({ code: "verification-failed", severity: "error", message: "post-write verification did not match the plan" });
    return { ok: false, report, applied: false, alreadyApplied: false, manifest };
  }
  const applied: MigrationManifest = { ...manifest, status: "applied", appliedAt: new Date(now()).toISOString(), targetRevisionBefore: targetRevision };
  await writeTextAtomic(paths.manifest, JSON.stringify(applied, null, 2) + "\n");
  return { ...plan, ok: true, applied: true, alreadyApplied: false, manifest: applied, targetRevision };
}

async function writeBackupsAndManifest(
  paths: MigrationPaths,
  sourceHashes: { superKanban: string; taskboard: string },
  loaded: { skText: string; tbText: string },
  targetExisted: boolean,
  count: number,
  nowMs: number,
): Promise<MigrationManifest> {
  await fsp.mkdir(paths.backupsDir, { recursive: true });
  const skBackup = path.join(paths.backupsDir, "super-kanban-state.backup.json");
  const tbBackup = path.join(paths.backupsDir, "dsh-taskboard.backup.json");
  await writeTextAtomic(skBackup, loaded.skText);
  await writeTextAtomic(tbBackup, loaded.tbText);
  const manifest: MigrationManifest = {
    version: 1,
    status: "prepared",
    startedAt: new Date(nowMs).toISOString(),
    sourceHashes,
    backups: {
      superKanban: { file: path.basename(skBackup), sha256: sourceHashes.superKanban },
      taskboard: { file: path.basename(tbBackup), sha256: sourceHashes.taskboard },
    },
    targetExisted,
    count,
  };
  await writeTextAtomic(paths.manifest, JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

export interface RollbackResult {
  ok: boolean;
  restored: Array<{ file: string; sha256: string }>;
  issue?: MigrationIssue;
}

/** Restore the two legacy ledgers byte-for-byte from the backups and drop the new target. */
export async function rollbackMigration(options: { dshHome: string; now?: () => number }): Promise<RollbackResult> {
  const now = options.now ?? (() => Date.now());
  const paths = migrationPaths(options.dshHome);
  let manifest: MigrationManifest;
  try { manifest = JSON.parse(await fsp.readFile(paths.manifest, "utf8")) as MigrationManifest; } catch {
    return { ok: false, restored: [], issue: { code: "no-manifest", severity: "error", message: "no migration manifest found" } };
  }
  const destinations = {
    superKanban: paths.superKanbanState,
    taskboard: paths.taskboardLedger,
  } as const;
  const restored: RollbackResult["restored"] = [];
  for (const key of ["superKanban", "taskboard"] as const) {
    const entry = manifest.backups?.[key];
    if (entry === undefined) return { ok: false, restored, issue: { code: "missing-backup", severity: "error", message: `manifest has no ${key} backup` } };
    const backupPath = path.join(paths.backupsDir, entry.file);
    let text: string;
    try { text = await fsp.readFile(backupPath, "utf8"); } catch {
      return { ok: false, restored, issue: { code: "missing-backup", severity: "error", message: `backup file for ${key} is missing` } };
    }
    if (sha256(text) !== entry.sha256) {
      return { ok: false, restored, issue: { code: "backup-hash-mismatch", severity: "error", message: `${key} backup hash does not match the manifest` } };
    }
    await writeTextAtomic(destinations[key], text);
    restored.push({ file: destinations[key], sha256: sha256(text) });
  }
  if (manifest.targetExisted === false) {
    await fsp.rm(paths.targetLedger, { force: true });
  }
  const rolledBack: MigrationManifest = { ...manifest, status: "rolled-back", rolledBackAt: new Date(now()).toISOString() };
  await writeTextAtomic(paths.manifest, JSON.stringify(rolledBack, null, 2) + "\n");
  return { ok: true, restored };
}
