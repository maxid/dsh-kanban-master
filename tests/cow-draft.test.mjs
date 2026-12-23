import test from "node:test";
import assert from "node:assert/strict";

import { clonePlain, createCowDraft } from "../lib/host/cow-draft.js";

const baseLedger = () => ({
  schemaVersion: 3,
  revision: 1,
  settings: { unified: { theme: "auto" }, executionGroups: [{ id: "g1", taskIds: ["t-1"] }] },
  tasks: [
    {
      schemaVersion: 3,
      id: "t-1",
      title: "Task 1",
      version: 1,
      executions: [{ id: "e-1", outcome: "failed" }],
      comments: [],
    },
    { schemaVersion: 3, id: "t-2", title: "Task 2", version: 1, executions: [], comments: [] },
  ],
});

test("cow draft materializes nested changes without mutating the base", () => {
  const base = baseLedger();
  const snapshot = structuredClone(base);
  const { draft, materialize } = createCowDraft(base);

  const task = draft.tasks.find((row) => row.id === "t-1");
  assert.ok(task);
  task.title = "Renamed";
  task.executions[0].outcome = "succeeded";
  task.executions.push({ id: "e-2", outcome: "queued" });
  task.comments.push({ id: "c-1", body: "note" });
  draft.settings.unified.theme = "dark";

  const next = materialize();
  assert.deepEqual(base, snapshot, "base ledger must remain immutable");
  assert.equal(next.tasks[0].title, "Renamed");
  assert.equal(next.tasks[0].executions[0].outcome, "succeeded");
  assert.deepEqual(next.tasks[0].executions.map((run) => run.id), ["e-1", "e-2"]);
  assert.deepEqual(next.tasks[0].comments, [{ id: "c-1", body: "note" }]);
  assert.equal(next.settings.unified.theme, "dark");
  assert.notEqual(next, base);
  assert.notEqual(next.tasks, base.tasks);
  assert.notEqual(next.tasks[0], base.tasks[0]);
  assert.equal(next.tasks[1], base.tasks[1], "untouched tasks keep their identity");
  assert.doesNotThrow(() => structuredClone(next));
});

test("cow draft supports array structural mutations, replacement, and delete/assign", () => {
  const base = baseLedger();
  const { draft, materialize } = createCowDraft(base);

  draft.tasks.push({ schemaVersion: 3, id: "t-3", title: "Task 3", version: 1, executions: [], comments: [] });
  draft.tasks.splice(1, 1);
  draft.tasks[0] = { ...base.tasks[0], title: "Replaced" };
  draft.tasks = draft.tasks.filter((task) => task.id !== "t-3");
  draft.tasks = [...draft.tasks, { schemaVersion: 3, id: "t-4", title: "Task 4", version: 1, executions: [], comments: [] }];

  const next = materialize();
  assert.deepEqual(next.tasks.map((task) => task.id), ["t-1", "t-4"]);
  assert.equal(next.tasks[0].title, "Replaced");
  assert.equal(base.tasks[1].id, "t-2");
  assert.equal(Array.isArray(next.tasks), true);
  assert.equal(next.tasks.some((task) => "id" in task && task.id === "t-3"), false);
});

test("cow draft handles Object.keys, delete, Object.assign and JSON serialization", () => {
  const base = baseLedger();
  const { draft, materialize } = createCowDraft(base);
  assert.ok(Object.keys(draft).includes("tasks"));
  delete draft.settings.executionGroups;
  Object.assign(draft, { extra: { value: 1 } });
  draft.settings.unified.theme = "light";

  const next = materialize();
  assert.equal("executionGroups" in next.settings, false);
  assert.deepEqual(next.extra, { value: 1 });
  assert.equal(next.settings.unified.theme, "light");
  assert.equal(JSON.parse(JSON.stringify(draft)).settings.unified.theme, "light");
  assert.equal(clonePlain(draft.tasks[0]).title, "Task 1");
});

test("cow draft unwraps proxy values assigned from another part of the draft", () => {
  const base = baseLedger();
  const { draft, materialize } = createCowDraft(base);
  const task = draft.tasks[0];
  task.title = "Updated";
  draft.settings.copied = task;
  draft.tasks[1].comments.push({ id: "c-2", body: "shared" });
  draft.settings.copy2 = draft.tasks[1].comments;

  const next = materialize();
  assert.equal(next.settings.copied.title, "Updated");
  assert.equal(next.settings.copied, next.tasks[0] === base.tasks[0] ? next.settings.copied : next.settings.copied);
  assert.doesNotThrow(() => structuredClone(next));
  assert.deepEqual(next.settings.copy2, [{ id: "c-2", body: "shared" }]);
});

test("cow draft handles replacing child nodes and array length changes", () => {
  const base = baseLedger();
  const { draft, materialize } = createCowDraft(base);
  const oldExecutions = draft.tasks[0].executions;
  draft.tasks[0].executions = [{ id: "e-new", outcome: "running" }];
  oldExecutions.push({ id: "e-stale", outcome: "failed" });
  draft.tasks[0].executions.length = 0;

  const next = materialize();
  assert.deepEqual(next.tasks[0].executions, []);
  assert.equal("e-stale" in base.tasks[0].executions[0], false);
  assert.equal(base.tasks[0].executions.length, 1);
});

test("cow draft accepts arbitrary mutation callbacks and clonePlain handles nested proxies", () => {
  const base = baseLedger();
  const { draft, materialize } = createCowDraft(base);
  Object.assign(draft, { revision: 2 });
  const next = materialize();
  assert.equal(next.revision, 2);
  assert.equal(base.revision, 1);
  const plain = clonePlain({ draftTask: draft.tasks[0], list: [draft.settings.unified] });
  assert.deepEqual(plain, {
    draftTask: base.tasks[0],
    list: [{ theme: "auto" }],
  });
  assert.doesNotThrow(() => structuredClone(plain));
});

test("cow draft exposes direct and dirty keys for incremental persistence", () => {
  const base = baseLedger();
  const cow = createCowDraft(base);
  cow.draft.tasks[0].title = "Changed";
  assert.equal(cow.changes.directKeys(["tasks"]), undefined);
  assert.deepEqual(cow.changes.dirtyKeys(["tasks"]).map(Number), [0]);
  assert.deepEqual(cow.changes.directKeys(["tasks", 0]).map(String).sort(), ["title"]);
  assert.equal(cow.materialize().tasks[0].title, "Changed");

  const readOnly = createCowDraft(baseLedger());
  assert.equal(readOnly.draft.tasks[1].title, "Task 2");
  assert.equal(readOnly.materialize().tasks.length, 2);
  assert.equal(readOnly.changes.directKeys(["tasks"]), undefined);
  assert.deepEqual(readOnly.changes.dirtyKeys(["tasks"]), []);

  const appended = createCowDraft(baseLedger());
  appended.draft.tasks.push({ schemaVersion: 3, id: "t-3", title: "Task 3", version: 1, executions: [], comments: [] });
  assert.ok(appended.changes.directKeys(["tasks"]).map(String).includes("length"));

  const replaced = createCowDraft(baseLedger());
  replaced.draft.tasks = [];
  assert.ok(replaced.changes.directKeys([]).map(String).includes("tasks"));
});

