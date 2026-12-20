import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";

import { migrateAll, summarize } from "../scripts/migrate-dry-run.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (relative) => JSON.parse(readFileSync(path.join(root, relative), "utf8"));

const sk = readJson("tests/fixtures/legacy/super-kanban-state-v2.json");
const tb = readJson("tests/fixtures/legacy/dsh-taskboard-ledger-v1.json");
const golden = readJson("tests/fixtures/golden/task-v3-migrated.json");
const schema = readJson("schema/task-v3.schema.json");
const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);

const SK_TASK_FIELDS = [
  "acceptanceCriteria", "ai", "archived", "artifacts", "attention", "completionBasis",
  "createdAt", "creationSource", "dueDate", "evidence", "goal", "history", "id",
  "issues", "keyFacts", "lastActivityAt", "lockedFields", "milestones", "nextSteps",
  "notes", "origin", "primarySessionId", "priority", "progress", "projectId",
  "relations", "resolvedIssues", "review", "sessionContext", "sessions", "status",
  "subtasks", "tags", "title", "updatedAt", "workspaceId", "workspacePath",
  "workspaceTitle",
];
const TB_TASK_FIELDS = [
  "blocked", "blockedBy", "branch", "branches", "checklist", "claimedAt", "claimedBy",
  "comments", "createdAt", "createdBy", "description", "execution", "executions",
  "executionsPruned", "external", "id", "isolation", "jira", "jiraAcceptance",
  "model", "permission", "presetId", "prompt", "spawnedFrom", "status", "title",
  "trashedAt", "updatedAt", "updatedBy", "urgency", "version", "waitingForHuman",
  "waitingReason", "workspaceId",
];

test("legacy fixtures are synthetic and cover every top-level field/status", () => {
  const skText = JSON.stringify(sk);
  const tbText = JSON.stringify(tb);
  for (const text of [skText, tbText]) {
    assert.doesNotMatch(text, /\/Users\//);
    assert.doesNotMatch(text, /session-ca638f3f/);
    assert.doesNotMatch(text, /token=/);
  }
  assert.ok(sk.tasks.every((task) => task.title.includes("合成")));
  assert.ok(tb.tasks.every((task) => task.title.includes("合成")));
  assert.equal(sk.tasks.length, 6);
  assert.equal(tb.tasks.length, 8);

  assert.deepEqual([...new Set(sk.tasks.flatMap((task) => Object.keys(task)))].sort(), [...SK_TASK_FIELDS].sort());
  assert.deepEqual([...new Set(tb.tasks.flatMap((task) => Object.keys(task)))].sort(), [...TB_TASK_FIELDS].sort());

  assert.deepEqual([...new Set(sk.tasks.map((task) => task.status))].sort(), ["backlog", "blocked", "done", "in_progress"]);
  assert.ok(sk.tasks.some((task) => task.archived === true));
  assert.deepEqual(
    [...new Set(tb.tasks.map((task) => task.status))].sort(),
    ["archived", "backlog", "canceled", "done", "in_progress", "in_review", "todo"],
  );
});

test("golden v3 outputs match the dry-run mapping and validate as Task v3", () => {
  const migrated = migrateAll();
  assert.deepEqual(migrated, golden);
  const all = [...golden.fromSuperKanban, ...golden.fromDshTaskboard];
  assert.equal(all.length, 14);
  for (const task of all) {
    assert.ok(validate(task), `${task.id}: ${JSON.stringify(validate.errors)}`);
  }
  assert.equal(golden.fromSuperKanban.find((task) => task.id === "t_0000000000000004").status, "in_review");
  assert.equal(golden.fromSuperKanban.find((task) => task.id === "t_0000000000000005").status, "done");
  assert.equal(golden.fromSuperKanban.find((task) => task.id === "t_0000000000000003").blocked, true);
  assert.equal(golden.fromSuperKanban.find((task) => task.id === "t_0000000000000006").status, "archived");
  assert.equal(golden.fromSuperKanban.find((task) => task.id === "t_0000000000000006").archivedFromStatus, "done");
});

test("dry-run is deterministic and reports zero writes", () => {
  const first = summarize();
  const second = summarize();
  assert.deepEqual(first, second);
  assert.equal(first.writes, 0);
  assert.equal(first.dryRun, true);
  assert.deepEqual(first.totals, { superKanban: 6, dshTaskboard: 8, unified: 14 });
  assert.deepEqual(first.status, {
    backlog: 2,
    in_progress: 3,
    in_review: 2,
    done: 2,
    archived: 2,
    todo: 2,
    canceled: 1,
  });
});
