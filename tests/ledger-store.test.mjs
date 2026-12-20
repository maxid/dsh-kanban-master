import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  LedgerStore,
  LedgerTaskNotFoundError,
  LedgerVersionConflictError,
  assertTaskVersion,
  defaultLedgerPath,
} from "../lib/host/ledger-store.js";
import { createEmptyLedgerV3, parseLedgerV3 } from "../lib/shared/ledger-v3.js";

const makeTask = (i) => ({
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
});

async function fixture(t, name = "ledger") {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-master-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, name);
  return { dir, filePath, store: new LedgerStore({ filePath, maxBackups: 3 }) };
}

test("missing ledger loads as empty v3; a commit persists and increments revision", async (t) => {
  const f = await fixture(t);
  assert.equal(defaultLedgerPath("/tmp/home"), "/tmp/home/dsh-kanban-master.json");
  const empty = await f.store.load();
  assert.deepEqual(empty, createEmptyLedgerV3());

  const first = await f.store.mutate("add", (draft) => {
    draft.tasks.push(makeTask(1));
    return "added";
  });
  assert.deepEqual(first, { result: "added", revision: 1 });
  assert.equal(f.store.snapshot.revision, 1);
  assert.equal(f.store.snapshot.tasks.length, 1);

  const reloaded = new LedgerStore({ filePath: f.filePath });
  await reloaded.load();
  assert.equal(reloaded.snapshot.revision, 1);
  assert.equal(reloaded.snapshot.tasks[0].title, "Task 1");
});

test("concurrent mutations are serialized: every write lands exactly once", async (t) => {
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
  assert.deepEqual([...new Set(f.store.snapshot.tasks.map((task) => task.id))].length, 25);
  const reread = new LedgerStore({ filePath: f.filePath });
  await reread.load();
  assert.equal(reread.snapshot.tasks.length, 25);
  const leftovers = (await fsp.readdir(f.dir)).filter((name) => name.endsWith(".tmp"));
  assert.deepEqual(leftovers, []);
});

test("ifVersion is exact: a stale task write conflicts before any write", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("add", (draft) => draft.tasks.push(makeTask(1)));
  const updated = await f.store.mutateTask("t-1", 1, "update", (task) => {
    task.title = "Renamed";
    task.version = 2;
  });
  assert.equal(updated.revision, 2);
  assert.equal(f.store.snapshot.tasks[0].version, 2);
  const bytes = await fsp.readFile(f.filePath, "utf8");
  await assert.rejects(
    () => f.store.mutateTask("t-1", 1, "stale", (task) => { task.title = "should not land"; }),
    (error) => error instanceof LedgerVersionConflictError &&
      error.code === "revision-conflict" && error.expected === 1 && error.actual === 2,
  );
  assert.equal(await fsp.readFile(f.filePath, "utf8"), bytes);
  assert.equal(f.store.snapshot.tasks[0].title, "Renamed");
  assert.equal(f.store.snapshot.revision, 2);
  await assert.rejects(() => f.store.mutateTask("missing", 1, "missing", () => {}), LedgerTaskNotFoundError);
  assert.throws(() => assertTaskVersion({ id: "t-1", version: 2 }, 9), LedgerVersionConflictError);
});

test("a throwing or invalid mutation leaves the snapshot and the file untouched", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("add", (draft) => draft.tasks.push(makeTask(1)));
  const before = await fsp.readFile(f.filePath, "utf8");
  await assert.rejects(() => f.store.mutate("explode", (draft) => {
    draft.tasks[0].title = "changed in draft";
    throw new Error("boom");
  }), /boom/);
  assert.equal(await fsp.readFile(f.filePath, "utf8"), before);
  assert.equal(f.store.snapshot.tasks[0].title, "Task 1");
  assert.equal(f.store.snapshot.revision, 1);

  await assert.rejects(() => f.store.mutate("invalid", (draft) => {
    draft.tasks[0].status = "blocked"; // not a v3 status
  }), /status/);
  assert.equal(await fsp.readFile(f.filePath, "utf8"), before);
  assert.equal(f.store.snapshot.revision, 1);
});

test("backups keep the previous bytes, retention is bounded, and restore works", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("add", (draft) => draft.tasks.push(makeTask(1)));
  const rev1 = await fsp.readFile(f.filePath, "utf8");
  await f.store.mutate("rename", (draft) => { draft.tasks[0].title = "Title 2"; });
  await f.store.mutate("rename", (draft) => { draft.tasks[0].title = "Title 3"; });
  const backups = await f.store.listBackups();
  assert.equal(backups.length, 2);
  assert.equal(JSON.parse(await fsp.readFile(backups[0], "utf8")).revision, 1);
  assert.equal(await fsp.readFile(backups[0], "utf8"), rev1);

  const restored = await f.store.restoreBackup(backups[0]);
  assert.equal(restored.revision, 4);
  assert.equal(restored.tasks[0].title, "Task 1");
  const afterRestore = new LedgerStore({ filePath: f.filePath });
  await afterRestore.load();
  assert.equal(afterRestore.snapshot.tasks[0].title, "Task 1");
  assert.ok((await f.store.listBackups()).length <= 3, "backup retention is bounded");
});

test("corrupt JSON and unknown schema are never overwritten", async (t) => {
  for (const [content, code] of [
    ["{not json", "invalid-json"],
    [JSON.stringify({ schemaVersion: 4, revision: 0, tasks: [] }), "unsupported-schema"],
    [JSON.stringify({ schemaVersion: 3, revision: 0, tasks: [{ id: "x" }] }), "invalid-ledger"],
    [JSON.stringify({ schemaVersion: 3, revision: -1, tasks: [] }), "invalid-ledger"],
  ]) {
    const f = await fixture(t);
    await fsp.writeFile(f.filePath, content);
    await assert.rejects(() => f.store.load(), (error) => error.code === code);
    await assert.rejects(() => f.store.mutate("add", (draft) => { draft.tasks.push(makeTask(1)); }));
    assert.equal(await fsp.readFile(f.filePath, "utf8"), content);
  }
  assert.throws(() => parseLedgerV3({ schemaVersion: 2 }), (error) => error.code === "unsupported-schema");
});

test("a leftover temp file from a crash is ignored and does not corrupt later writes", async (t) => {
  const f = await fixture(t);
  await f.store.mutate("add", (draft) => draft.tasks.push(makeTask(1)));
  await fsp.writeFile(path.join(f.dir, ".dsh-kanban-master.json.999.1.deadbeef.tmp"), "{truncated");
  const reopened = new LedgerStore({ filePath: f.filePath });
  await reopened.load();
  assert.equal(reopened.snapshot.tasks[0].title, "Task 1");
  await reopened.mutate("rename", (draft) => { draft.tasks[0].title = "After crash debris"; });
  const parsed = JSON.parse(await fsp.readFile(f.filePath, "utf8"));
  assert.equal(parsed.revision, 2);
  assert.equal(parsed.tasks[0].title, "After crash debris");
});
