import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { SqliteLedgerStore } from "../lib/host/sqlite-ledger-store.js";
import {
  LedgerTaskNotFoundError,
  LedgerVersionConflictError,
} from "../lib/host/ledger-store.js";
import { createEmptyLedgerV3 } from "../lib/shared/ledger-v3.js";

const makeTask = (i, extra = {}) => ({
  schemaVersion: 3,
  id: `t-${i}`,
  title: `Task ${i}`,
  description: "",
  prompt: "",
  workspaceId: "ws-fixture",
  status: "backlog",
  blocked: false,
  priority: "P2",
  tags: [],
  origin: "manual",
  lockedFields: [],
  comments: [],
  executions: [],
  version: 1,
  createdAt: 1793694532136,
  updatedAt: 1793694532136,
  ...extra,
});

async function fixture(t, name = "ledger.sqlite") {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-sqlite-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, name);
  const store = new SqliteLedgerStore({ filePath, maxBackups: 3 });
  t.after(() => store.close());
  return { dir, filePath, store };
}

test("SQLite store: empty DB loads as v3; commits persist rows, revision, and full ledger", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await f.store.load(), createEmptyLedgerV3());

  const first = await f.store.mutate("seed", (draft) => {
    draft.tasks.push(makeTask(1, {
      comments: [{ id: "c-1", body: "hello", createdAt: 1, author: { kind: "user" } }],
      executions: [{ id: "e-1", outcome: "succeeded", attempt: 1, report: { summary: "done" } }],
    }));
    draft.settings = { unified: { locale: "en" }, progressPolicies: { "ws-fixture": "serial" } };
    draft.scan = { processed: 3 };
    draft.activity = [{ id: "a-1" }];
    return "seeded";
  });
  assert.deepEqual(first, { result: "seeded", revision: 1 });
  assert.equal(f.store.snapshot.revision, 1);
  assert.equal(f.store.snapshot.tasks.length, 1);
  assert.equal(f.store.snapshot.settings.unified.locale, "en");

  const reopened = new SqliteLedgerStore({ filePath: f.filePath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.equal(reopened.snapshot.revision, 1);
  assert.equal(reopened.snapshot.tasks[0].title, "Task 1");
  assert.equal(reopened.snapshot.tasks[0].comments[0].body, "hello");
  assert.equal(reopened.snapshot.tasks[0].executions[0].report.summary, "done");
  assert.equal(reopened.snapshot.settings.progressPolicies["ws-fixture"], "serial");
  assert.deepEqual(reopened.snapshot.scan, { processed: 3 });
  assert.deepEqual(reopened.snapshot.activity, [{ id: "a-1" }]);
});

test("SQLite store: concurrent mutations serialize and preserve every write", async (t) => {
  const f = await fixture(t);
  await f.store.load();
  const jobs = Array.from({ length: 25 }, (_, i) => f.store.mutate("append", (draft) => {
    draft.tasks.push(makeTask(i));
    draft.scan = { processed: (draft.scan?.processed ?? 0) + 1 };
  }));
  const results = await Promise.all(jobs);
  assert.equal(f.store.snapshot.tasks.length, 25);
  assert.equal(f.store.snapshot.revision, 25);
  assert.ok(results.every((entry) => Number.isInteger(entry.revision)));
  assert.equal(new Set(f.store.snapshot.tasks.map((task) => task.id)).size, 25);
  assert.equal(f.store.snapshot.scan.processed, 25);
  const reopened = new SqliteLedgerStore({ filePath: f.filePath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.equal(reopened.snapshot.tasks.length, 25);
  assert.equal(reopened.snapshot.revision, 25);
});

test("SQLite store: mutateTask checks ifVersion before writes and persists nested edits", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("add", (draft) => draft.tasks.push(makeTask(1)));
  const updated = await f.store.mutateTask("t-1", 1, "update", (task, draft) => {
    task.title = "Renamed";
    task.version = 2;
    task.executions.push({ id: "e-1", outcome: "queued" });
    draft.settings = { progressSort: "title" };
    return "ok";
  });
  assert.deepEqual(updated, { result: "ok", revision: 2 });
  assert.equal(f.store.snapshot.tasks[0].version, 2);
  assert.equal(f.store.snapshot.tasks[0].title, "Renamed");
  assert.equal(f.store.snapshot.tasks[0].executions[0].outcome, "queued");
  assert.equal(f.store.snapshot.settings.progressSort, "title");

  await assert.rejects(
    () => f.store.mutateTask("t-1", 1, "stale", (task) => { task.title = "should not land"; }),
    (error) => error instanceof LedgerVersionConflictError &&
      error.code === "revision-conflict" && error.expected === 1 && error.actual === 2,
  );
  assert.equal(f.store.snapshot.tasks[0].title, "Renamed");
  assert.equal(f.store.snapshot.revision, 2);
  await assert.rejects(() => f.store.mutateTask("missing", 1, "missing", () => {}), LedgerTaskNotFoundError);

  const reopened = new SqliteLedgerStore({ filePath: f.filePath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.equal(reopened.snapshot.revision, 2);
  assert.equal(reopened.snapshot.tasks[0].title, "Renamed");
  assert.equal(reopened.snapshot.settings.progressSort, "title");
});

test("SQLite store: throwing, invalid, or duplicate mutations leave snapshot and DB untouched", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("add", (draft) => draft.tasks.push(makeTask(1)));
  const before = structuredClone(f.store.snapshot);

  await assert.rejects(() => f.store.mutate("explode", (draft) => {
    draft.tasks[0].title = "changed in draft";
    draft.settings = { bad: true };
    throw new Error("boom");
  }), /boom/);
  assert.deepEqual(f.store.snapshot, before);

  await assert.rejects(() => f.store.mutate("invalid", (draft) => {
    draft.tasks[0].status = "blocked";
  }), /status/);
  assert.deepEqual(f.store.snapshot, before);

  await assert.rejects(() => f.store.mutate("duplicate", (draft) => {
    draft.tasks.push(makeTask(1));
  }), /duplicate/);
  assert.deepEqual(f.store.snapshot, before);

  const reopened = new SqliteLedgerStore({ filePath: f.filePath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.deepEqual(reopened.snapshot, before);
});

test("SQLite store: task order, replacements, deletions, and top-level replace round-trip", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("seed", (draft) => {
    draft.tasks.push(makeTask(1), makeTask(2), makeTask(3));
    draft.settings = { unified: { locale: "zh" } };
  });
  await f.store.mutate("reorder-delete", (draft) => {
    draft.tasks.splice(1, 1);
    draft.tasks = draft.tasks.filter((task) => task.id !== "t-3");
    draft.tasks.push(makeTask(4));
    draft.tasks[0] = makeTask(1, { title: "Replaced 1", version: 2 });
  });
  await f.store.mutate("replace-root", (draft) => {
    const revision = draft.revision;
    for (const key of Object.keys(draft)) if (key !== "revision" && key !== "schemaVersion") delete draft[key];
    Object.assign(draft, {
      tasks: [makeTask(9, { title: "Only task" })],
      settings: { unified: { locale: "en" } },
      extra: { imported: true },
    });
    draft.revision = revision;
  });

  const reopened = new SqliteLedgerStore({ filePath: f.filePath });
  t.after(() => reopened.close());
  await reopened.load();
  assert.deepEqual(reopened.snapshot.tasks.map((task) => task.id), ["t-9"]);
  assert.equal(reopened.snapshot.tasks[0].title, "Only task");
  assert.equal(reopened.snapshot.settings.unified.locale, "en");
  assert.deepEqual(reopened.snapshot.extra, { imported: true });
  assert.equal(reopened.snapshot.revision, 3);
});

test("SQLite store records change log entries and notifies subscribers", async (t) => {
  const f = await fixture(t);
  const seen = [];
  const unsubscribe = f.store.subscribe((ledger) => seen.push(ledger.revision));
  f.store.subscribe(() => { throw new Error("listener failure must not break commit"); });
  await f.store.mutate("seed", (draft) => draft.tasks.push(makeTask(1), makeTask(2)));
  await f.store.mutateTask("t-1", 1, "rename", (task) => { task.title = "New title"; task.version = 2; });
  await f.store.mutate("delete", (draft) => { draft.tasks.splice(0, 1); });
  unsubscribe();
  assert.deepEqual(seen, [1, 2, 3]);

  const db = new DatabaseSync(f.filePath, { readOnly: true });
  try {
    const rows = db.prepare("SELECT revision, reason, changed_ids FROM task_changes ORDER BY revision").all()
      .map((row) => ({ revision: Number(row.revision), reason: row.reason, changed_ids: JSON.parse(row.changed_ids) }));
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], { revision: 1, reason: "seed", changed_ids: { upserted: ["t-1", "t-2"], deleted: [] } });
    assert.deepEqual(rows[1], { revision: 2, reason: "rename", changed_ids: { upserted: ["t-1"], deleted: [] } });
    assert.deepEqual(rows[2], { revision: 3, reason: "delete", changed_ids: { upserted: [], deleted: ["t-1"] } });
  } finally {
    db.close();
  }
});

test("SQLite store exposes direct task lookup that follows reorder and deletion", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("seed", (draft) => draft.tasks.push(makeTask(1), makeTask(2), makeTask(3)));
  assert.equal(f.store.getTask("t-2")?.title, "Task 2");
  await f.store.mutate("reorder", (draft) => {
    draft.tasks.reverse();
    draft.tasks.splice(1, 1);
    draft.tasks.push(makeTask(4));
  });
  assert.equal(f.store.getTask("t-2"), undefined);
  assert.equal(f.store.getTask("t-3")?.title, "Task 3");
  await f.store.mutateTask("t-3", 1, "rename", (task) => { task.title = "Renamed"; task.version = 2; });
  assert.equal(f.store.getTask("t-3")?.title, "Renamed");
  assert.equal(f.store.getTask("missing"), undefined);
});

test("SQLite store uses WAL mode and indexed board columns", async (t) => {
  const f = await fixture(t);
  await f.store.load();
  const db = new DatabaseSync(f.filePath, { readOnly: true });
  try {
    assert.equal(String(db.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
    const columns = db.prepare("PRAGMA table_info(tasks)").all().map((row) => row.name);
    for (const name of ["id", "workspace_id", "status", "priority", "updated_at", "trashed_at", "version", "payload"]) {
      assert.ok(columns.includes(name), `missing column ${name}`);
    }
    const indexes = db.prepare("PRAGMA index_list(tasks)").all().map((row) => row.name);
    assert.ok(indexes.includes("idx_tasks_board"));
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='task_changes'").get();
    assert.ok(table);
  } finally {
    db.close();
  }
});
