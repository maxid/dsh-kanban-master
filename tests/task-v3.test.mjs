import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";

import {
  HUMAN_ONLY_STATUSES,
  TASK_SCHEMA_VERSION,
  TASK_STATUSES,
  TASK_SUBAGENTS,
  TASK_SUBAGENT_LABELS,
  TASK_SUBAGENT_TOOLS,
  TASK_TRANSITIONS,
  agentMaySetStatus,
  canTransition,
  isBlockedFromSuperKanban,
  priorityFromUrgency,
  statusFromSuperKanban,
  versionMatches,
} from "../lib/shared/task-v3.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(readFileSync(path.join(root, "schema", "task-v3.schema.json"), "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

const examples = [
  "task-v3.from-super-kanban.json",
  "task-v3.from-dsh-taskboard.json",
].map((name) => ({
  name,
  value: JSON.parse(readFileSync(path.join(root, "examples", name), "utf8")),
}));

test("task v3 samples validate and survive a JSON round-trip", () => {
  for (const { name, value } of examples) {
    assert.ok(validate(value), `${name}: ${JSON.stringify(validate.errors)}`);
    assert.deepEqual(JSON.parse(JSON.stringify(value)), value);
  }
});

test("schema rejects states, priorities and fields outside the unified model", () => {
  const base = examples[0].value;
  const invalid = (patch) => {
    const candidate = structuredClone(base);
    Object.assign(candidate, patch);
    assert.equal(validate(candidate), false, JSON.stringify(patch));
  };
  invalid({ status: "blocked" }); // blocked must be a marker, never a status
  invalid({ priority: "urgent" }); // urgency is migrated to P0-P3
  invalid({ urgency: "normal" }); // not a top-level v3 field
  invalid({ schemaVersion: 2 });
  invalid({ progress: 101 });
  invalid({ tags: "not-an-array" });
  invalid({ subagent: "gemini" });
});

test("task v3 accepts the DSH codex and claude-code subagents only", () => {
  const base = examples[0].value;
  assert.deepEqual([...TASK_SUBAGENTS], ["codex", "claude-code"]);
  assert.deepEqual(TASK_SUBAGENT_LABELS, { codex: "Codex", "claude-code": "Claude Code" });
  assert.deepEqual(TASK_SUBAGENT_TOOLS, { codex: "subagent_codex", "claude-code": "subagent_claude_code" });
  for (const subagent of ["codex", "claude-code", null]) {
    const candidate = { ...structuredClone(base), subagent };
    assert.ok(validate(candidate), `${subagent}: ${JSON.stringify(validate.errors)}`);
  }
});

test("state machine follows dsh-taskboard and keeps done human-only", () => {
  assert.equal(TASK_SCHEMA_VERSION, 3);
  assert.deepEqual([...TASK_STATUSES], [
    "backlog",
    "todo",
    "in_progress",
    "in_review",
    "done",
    "canceled",
    "archived",
  ]);
  assert.equal(canTransition("backlog", "todo"), true);
  assert.equal(canTransition("backlog", "in_progress"), false);
  assert.equal(canTransition("todo", "in_progress"), true);
  assert.equal(canTransition("in_progress", "in_review"), true);
  assert.equal(canTransition("in_review", "done"), true);
  assert.equal(canTransition("done", "todo"), true);
  assert.equal(canTransition("archived", "todo"), false);
  for (const from of TASK_STATUSES) {
    for (const to of TASK_TRANSITIONS[from]) assert.equal(canTransition(from, to), true);
  }
  assert.deepEqual([...HUMAN_ONLY_STATUSES], ["done"]);
  assert.equal(agentMaySetStatus("done"), false);
  for (const status of TASK_STATUSES.filter((s) => s !== "done")) {
    assert.equal(agentMaySetStatus(status), true);
  }
});

test("Super Kanban status/priority mapping preserves human acceptance", () => {
  assert.equal(statusFromSuperKanban("backlog"), "backlog");
  assert.equal(statusFromSuperKanban("in_progress"), "in_progress");
  assert.equal(statusFromSuperKanban("blocked"), "in_progress");
  assert.equal(isBlockedFromSuperKanban("blocked"), true);
  assert.equal(isBlockedFromSuperKanban("in_progress"), false);
  assert.equal(statusFromSuperKanban("done", { completionBasis: "user" }), "done");
  assert.equal(statusFromSuperKanban("done", { completionBasis: null }), "in_review");
  assert.equal(statusFromSuperKanban("done"), "in_review");
  assert.equal(statusFromSuperKanban("in_progress", { archived: true }), "archived");
  assert.equal(statusFromSuperKanban("done", { archived: true, completionBasis: "user" }), "archived");
  assert.equal(priorityFromUrgency("urgent"), "P0");
  assert.equal(priorityFromUrgency("normal"), "P1");
  assert.equal(priorityFromUrgency("relaxed"), "P3");
  assert.equal(priorityFromUrgency("something-new"), "P2");
});

test("ifVersion uses exact version matching (a stale write conflicts)", () => {
  assert.equal(versionMatches(3, 3), true);
  assert.equal(versionMatches(3, 2), false);
  assert.equal(versionMatches(3, Number.NaN), false);
  assert.equal(versionMatches(3, 3.5), false);
});
