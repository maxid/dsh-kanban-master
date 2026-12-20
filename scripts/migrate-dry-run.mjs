#!/usr/bin/env node
/**
 * INT-003 migration dry-run skeleton.
 *
 * Reads the synthetic legacy fixtures (Super Kanban state v2 + dsh-taskboard
 * ledger v1), maps their tasks onto Task v3 per the INT-002 field mapping,
 * and prints a summary. It is read-only: it never writes to a DSH home or a
 * user ledger. The full migrator (backup / dry-run plan / rollback) lands in
 * INT-202; this skeleton fixes the golden expectations for the fixtures.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  TASK_SCHEMA_VERSION,
  isBlockedFromSuperKanban,
  priorityFromUrgency,
  statusFromSuperKanban,
} from "../lib/shared/task-v3.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SK_FIXTURE = path.join(ROOT, "tests", "fixtures", "legacy", "super-kanban-state-v2.json");
const TB_FIXTURE = path.join(ROOT, "tests", "fixtures", "legacy", "dsh-taskboard-ledger-v1.json");

function epochMs(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

/** Map one Super Kanban task (state.json v2) to Task v3. */
export function migrateSuperKanbanTask(raw) {
  const oldStatus = typeof raw.status === "string" ? raw.status : "backlog";
  const archived = raw.archived === true;
  const mappedBeforeArchive = statusFromSuperKanban(oldStatus, {
    archived: false,
    completionBasis: raw.completionBasis ?? null,
  });
  const origin = raw.origin === "manual" ? "manual" : "session";
  const out = {
    schemaVersion: TASK_SCHEMA_VERSION,
    id: raw.id,
    title: raw.title ?? "",
    description: raw.description ?? "",
    prompt: raw.prompt ?? "",
    workspaceId: raw.workspaceId ?? "",
    status: archived ? "archived" : mappedBeforeArchive,
    blocked: isBlockedFromSuperKanban(oldStatus) || raw.blocked === true,
    priority: raw.priority ?? "P2",
    tags: raw.tags ?? [],
    origin,
    lockedFields: raw.lockedFields ?? [],
    comments: raw.comments ?? [],
    executions: raw.executions ?? [],
    version: raw.version ?? 1,
    createdAt: epochMs(raw.createdAt),
    updatedAt: epochMs(raw.updatedAt),
    createdBy: raw.createdBy ?? { kind: "system" },
    updatedBy: raw.updatedBy ?? { kind: "system" },
    legacyRefs: [
      {
        system: "super-kanban",
        id: raw.id,
        kind: "task",
        status: oldStatus,
        priority: raw.priority,
      },
      ...(raw.legacyRefs ?? []),
    ],
    legacy: {
      superKanbanOrigin: raw.origin,
      superKanbanStatus: raw.status,
    },
  };
  if (archived) out.archivedFromStatus = mappedBeforeArchive;
  if (raw.origin === "auto+edited") out.originEdited = true;

  const optional = [
    "workspaceTitle", "workspacePath", "projectId", "goal", "progress",
    "acceptanceCriteria", "subtasks", "evidence", "keyFacts", "issues",
    "nextSteps", "artifacts", "milestones", "sessions", "primarySessionId",
    "sessionContext", "ai", "attention", "review", "completionBasis",
    "history", "notes", "dueDate", "relations", "resolvedIssues",
    "lastActivityAt", "creationSource",
  ];
  for (const key of optional) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
}

/** Map one dsh-taskboard TaskRecord to Task v3. */
export function migrateTaskboardTask(raw) {
  const urgency = typeof raw.urgency === "string" ? raw.urgency : "normal";
  let origin = "manual";
  if (raw.external !== undefined) origin = "external";
  else if (raw.spawnedFrom !== undefined) origin = "periodic";
  else if (raw.createdBy?.kind === "agent") origin = "agent";

  const out = {
    schemaVersion: TASK_SCHEMA_VERSION,
    id: raw.id,
    title: raw.title ?? "",
    description: raw.description ?? "",
    prompt: raw.prompt ?? "",
    workspaceId: raw.workspaceId ?? "",
    status: raw.status,
    blocked: raw.blocked === true,
    priority: priorityFromUrgency(urgency),
    tags: [],
    origin,
    progress: null,
    creationSource: "taskboard",
    lockedFields: [],
    comments: raw.comments ?? [],
    executions: raw.executions ?? [],
    version: raw.version ?? 1,
    createdAt: raw.createdAt ?? 0,
    updatedAt: raw.updatedAt ?? 0,
    createdBy: raw.createdBy ?? { kind: "system" },
    updatedBy: raw.updatedBy ?? { kind: "system" },
    legacyRefs: [
      {
        system: "dsh-taskboard",
        id: raw.id,
        kind: "task",
        status: String(raw.status),
        urgency,
        version: raw.version ?? 1,
      },
    ],
    legacy: { urgency },
  };

  const optional = [
    "blockedBy", "waitingForHuman", "waitingReason", "execution", "model",
    "isolation", "presetId", "permission", "checklist", "branch", "branches",
    "claimedBy", "claimedAt", "executionsPruned", "spawnedFrom", "trashedAt",
    "external", "jira", "jiraAcceptance",
  ];
  for (const key of optional) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
}

export function loadFixtures() {
  const sk = JSON.parse(readFileSync(SK_FIXTURE, "utf8"));
  const tb = JSON.parse(readFileSync(TB_FIXTURE, "utf8"));
  return { sk, tb };
}

/** Migrate both fixtures without touching the source ledgers. */
export function migrateAll() {
  const { sk, tb } = loadFixtures();
  return {
    fromSuperKanban: sk.tasks.map(migrateSuperKanbanTask),
    fromDshTaskboard: tb.tasks.map(migrateTaskboardTask),
  };
}

function counts(values) {
  const out = {};
  for (const value of values) out[value] = (out[value] ?? 0) + 1;
  return out;
}

export function summarize() {
  const migrated = migrateAll();
  const all = [...migrated.fromSuperKanban, ...migrated.fromDshTaskboard];
  return {
    dryRun: true,
    writes: 0,
    totals: {
      superKanban: migrated.fromSuperKanban.length,
      dshTaskboard: migrated.fromDshTaskboard.length,
      unified: all.length,
    },
    status: counts(all.map((task) => task.status)),
    priority: counts(all.map((task) => task.priority)),
    origin: counts(all.map((task) => task.origin)),
  };
}

function main() {
  console.log(JSON.stringify(summarize(), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
