import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { openLedgerStore } from "../lib/host/ledger-open.js";
import { SqliteLedgerStore } from "../lib/host/sqlite-ledger-store.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { applyImport, exportLedger } from "../lib/host/transfer.js";
import { defaultSqlitePath } from "../lib/host/sqlite-migration.js";
import { LedgerFormatError } from "../lib/shared/ledger-v3.js";

const now = () => 1798000000000;

const makeTask = (i, extra = {}) => ({
  schemaVersion: 3,
  id: `t-${i}`,
  title: `Task ${i}`,
  description: "",
  prompt: "",
  workspaceId: "ws-int",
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

async function home(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "kanban-sqlite-int-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("openLedgerStore uses SQLite and auto-migrates an existing v3 JSON ledger", async (t) => {
  const dir = await home(t);
  const legacyPath = path.join(dir, "dsh-kanban-master.json");
  const legacy = JSON.stringify({
    schemaVersion: 3,
    revision: 4,
    tasks: [makeTask(1, { title: "Legacy task", status: "todo" })],
    settings: { unified: { locale: "zh" } },
  }, null, 2);
  await fsp.writeFile(legacyPath, legacy, "utf8");

  const store = openLedgerStore({ dshHome: dir, now });
  t.after(() => store.close?.());
  assert.ok(store instanceof SqliteLedgerStore);
  assert.equal(store.filePath, defaultSqlitePath(dir));
  const loaded = await store.load();
  assert.equal(loaded.revision, 4);
  assert.equal(loaded.tasks[0].title, "Legacy task");
  assert.ok(fs.existsSync(store.filePath));
  assert.ok(fs.existsSync(legacyPath));
  assert.equal(await fsp.readFile(legacyPath, "utf8"), legacy);
  assert.ok((await store.listBackups()).some((file) => file.endsWith("pre-sqlite.bak.json")));

  const emptyDir = await home(t);
  const fresh = openLedgerStore({ dshHome: emptyDir });
  t.after(() => fresh.close?.());
  assert.ok(fresh instanceof SqliteLedgerStore);
  assert.deepEqual((await fresh.load()).tasks, []);
});

test("TaskCenterService runs the full task workflow against SqliteLedgerStore", async (t) => {
  const dir = await home(t);
  const store = new SqliteLedgerStore({ filePath: path.join(dir, "ledger.sqlite"), now, backupIntervalMs: 60_000 });
  const service = new TaskCenterService({ store, now });
  await service.init();

  const created = await service.dispatch("task.create", {
    title: "SQLite workflow task", workspaceId: "ws-int", status: "todo", priority: "P1",
    checklist: ["one", "two"],
  });
  const id = created.data.id;
  assert.doesNotThrow(() => structuredClone(created.data));
  assert.equal(created.data.status, "todo");

  const moved = await service.dispatch("task.move", { id, ifVersion: 1, to: "in_progress" });
  assert.equal(moved.data.status, "in_progress");
  assert.doesNotThrow(() => structuredClone(moved.data));

  const comment = await service.dispatch("task.comment_add", { id, ifVersion: moved.data.version, body: "note" });
  assert.equal(comment.data.comments[0].body, "note");

  const checked = await service.dispatch("task.checklist", {
    id, ifVersion: comment.data.version, action: "check", itemId: checkedId(comment.data),
  });
  assert.equal(checked.data.checklist.find((item) => item.checked).text, "one");

  const movedReview = await service.dispatch("task.move", { id, ifVersion: checked.data.version, to: "in_review" });
  const accepted = await service.dispatch("task.accept", { id, ifVersion: movedReview.data.version, confirmUnchecked: true });
  assert.equal(accepted.data.status, "done");
  assert.equal(accepted.data.completionBasis, "user");
  assert.doesNotThrow(() => structuredClone(accepted.data));

  // Graph, settings, group and restore paths that use draft-level mutations.
  const settings = await service.dispatch("settings.update", { patch: { locale: "en", maxConcurrent: 4 } });
  assert.equal(settings.data.locale, "en");
  const sort = await service.dispatch("progress.sort", { sortBy: "title" });
  assert.equal(sort.data.sortBy, "title");

  const reopened = new SqliteLedgerStore({ filePath: store.filePath, now });
  t.after(() => reopened.close());
  await reopened.load();
  assert.equal(reopened.snapshot.tasks[0].status, "done");
  assert.equal(reopened.snapshot.tasks[0].comments[0].body, "note");
  assert.equal(reopened.snapshot.settings.unified.locale, "en");
  assert.equal(reopened.snapshot.settings.progressSort, "title");
  store.close();
});

function checkedId(task) {
  return task.checklist.find((item) => item.text === "one").id;
}

test("SQLite store creates bounded .bak.sqlite backups and restores them safely", async (t) => {
  const dir = await home(t);
  let clock = 1798000000000;
  const store = new SqliteLedgerStore({
    filePath: path.join(dir, "ledger.sqlite"),
    backupIntervalMs: 1000,
    now: () => clock,
    maxBackups: 2,
  });
  t.after(() => store.close());
  await store.mutate("seed", (draft) => draft.tasks.push(makeTask(1, { title: "Before" })));
  assert.deepEqual(await store.listBackups(), [], "empty-to-seed mutation has no previous data to snapshot");

  clock += 10_000;
  await store.mutate("rename-1", (draft) => { draft.tasks[0].title = "Middle"; });
  let backups = await store.listBackups();
  assert.equal(backups.length, 1);
  assert.ok(backups[0].endsWith(".bak.sqlite"));

  clock += 10_000;
  await store.mutate("rename-2", (draft) => { draft.tasks[0].title = "After"; });
  clock += 10_000;
  await store.mutate("rename-3", (draft) => { draft.tasks[0].title = "Latest"; });
  backups = await store.listBackups();
  assert.equal(backups.length, 2, "SQLite backup retention is bounded");

  const restored = await store.restoreBackup(backups[0]);
  assert.equal(restored.tasks[0].title, "Middle");
  assert.equal(store.snapshot.tasks[0].title, "Middle");
  const reopened = new SqliteLedgerStore({ filePath: store.filePath, now: () => clock });
  t.after(() => reopened.close());
  await reopened.load();
  assert.equal(reopened.snapshot.tasks[0].title, "Middle");
  assert.equal(reopened.snapshot.revision, restored.revision);

  await store.mutate("running", (draft) => {
    draft.tasks[0].executions = [{ id: "run-1", outcome: "running" }];
  });
  const latest = (await store.listBackups()).at(-1);
  await assert.rejects(() => store.restoreBackup(latest), (error) => error instanceof LedgerFormatError && error.code === "execution-active");
});

test("SQLite store restores legacy .bak.json backups and TaskCenterService accepts both backup formats", async (t) => {
  const dir = await home(t);
  const backupDir = path.join(dir, "backups");
  await fsp.mkdir(backupDir, { recursive: true });
  const legacyBackup = path.join(backupDir, "dsh-kanban-master.json.0000000001.2026-12-23T00-00-00-000Z.pre-sqlite.bak.json");
  await fsp.writeFile(legacyBackup, JSON.stringify({
    schemaVersion: 3, revision: 1, tasks: [makeTask(1, { title: "From legacy backup" })],
  }), "utf8");

  const store = new SqliteLedgerStore({
    filePath: path.join(dir, "dsh-kanban-master.sqlite"),
    backupDir,
    backupIntervalMs: 1_000_000,
    now,
  });
  const service = new TaskCenterService({ store, now });
  t.after(() => store.close());
  await service.init();
  await service.dispatch("task.create", { title: "Current task", workspaceId: "ws-int" });
  await service.dispatch("task.create", { title: "Current task 2", workspaceId: "ws-int" });

  const listed = await service.dispatch("backup.list", {});
  assert.ok(listed.data.backups.includes(legacyBackup));
  const restored = await service.dispatch("backup.restore", { file: legacyBackup });
  assert.equal(restored.data.tasks[0].title, "From legacy backup");
  assert.equal(store.snapshot.tasks[0].title, "From legacy backup");
  assert.equal(store.snapshot.revision, 3);

  // A new .bak.sqlite backup can also be restored through the command surface.
  const restarted = new SqliteLedgerStore({
    filePath: store.filePath,
    backupDir,
    backupIntervalMs: 0,
    now,
  });
  const service2 = new TaskCenterService({ store: restarted, now });
  await service2.init();
  await restarted.mutate("create second", (draft) => { draft.tasks.push(makeTask(2, { title: "Saved state" })); });
  await restarted.mutate("rename", (draft) => { draft.tasks[0].title = "Changed state"; });
  const backups = await restarted.listBackups();
  assert.ok(backups.some((file) => file.endsWith(".bak.sqlite")));
  const sqliteBackup = backups.filter((file) => file.endsWith(".bak.sqlite")).at(-1);
  const restoredSqlite = await service2.dispatch("backup.restore", { file: sqliteBackup });
  assert.equal(restoredSqlite.data.tasks[0].title, "From legacy backup");
  restarted.close();
});

test("transfer import/export stays compatible between JSON and SQLite stores and forces a backup", async (t) => {
  const dir = await home(t);
  const jsonStore = new LedgerStore({ filePath: path.join(dir, "legacy.json") });
  const jsonService = new TaskCenterService({ store: jsonStore });
  await jsonService.init();
  const a = (await jsonService.dispatch("task.create", { title: "JSON Alpha", status: "todo", workspaceId: "ws-int" })).data;
  const b = (await jsonService.dispatch("task.create", { title: "JSON Beta", status: "todo", workspaceId: "ws-int" })).data;
  const exported = exportLedger(jsonStore.snapshot);

  const sqliteStore = new SqliteLedgerStore({
    filePath: path.join(dir, "ledger.sqlite"),
    backupIntervalMs: 1_000_000,
    now,
  });
  t.after(() => sqliteStore.close());
  await sqliteStore.load();
  const beforeBackups = await sqliteStore.listBackups();
  const imported = await applyImport(sqliteStore, exported, "merge");
  assert.equal(imported.ok, true);
  assert.ok(imported.backup && imported.backup.endsWith(".bak.sqlite"));
  assert.ok(fs.existsSync(imported.backup));
  assert.equal((await sqliteStore.listBackups()).length, beforeBackups.length + 1);
  assert.deepEqual(sqliteStore.snapshot.tasks.map((task) => task.id).sort(), [a.id, b.id].sort());

  const exportedBack = exportLedger(sqliteStore.snapshot);
  const jsonStore2 = new LedgerStore({ filePath: path.join(dir, "legacy2.json") });
  const jsonService2 = new TaskCenterService({ store: jsonStore2 });
  await jsonService2.init();
  const importedBack = await applyImport(jsonStore2, exportedBack, "replace");
  assert.equal(importedBack.ok, true);
  assert.deepEqual(jsonStore2.snapshot.tasks.map((task) => task.title).sort(), ["JSON Alpha", "JSON Beta"]);
});
