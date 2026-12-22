import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { startGroupRunner } from "../lib/host/group-runner.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-groupcmd-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const a = (await service.dispatch("task.create", { title: "A", status: "todo" })).data;
  const b = (await service.dispatch("task.create", { title: "B", status: "todo" })).data;
  return { service, a, b };
}

test("preview and confirmed group execution share dependency order and reject stale plans", async (t) => {
  const { service, a, b } = await setup(t);
  const started = [];
  const engine = new ExecutionEngine({ service, backend: { async start({ task }) {
    started.push(task.title);
    return { sessionId: task.id, completion: Promise.resolve({ ok: true }) };
  } } });
  service.executionEngine = engine;
  const dispose = startGroupRunner(service, engine);
  t.after(dispose);
  await service.dispatch("task.update", { id: a.id, ifVersion: 1, patch: { blockedBy: [b.id] } });
  for (const fields of [{ blocked: true }, { waitingForHuman: true }, { workspaceId: "elsewhere" }, { execution: { mode: "scheduled", runAt: 100 } }]) {
    await service.dispatch("task.create", { title: "Excluded", status: "todo", ...fields });
  }
  const payload = { title: "Serial", policy: "serial", workspaceId: "inbox", run: true };
  const preview = async () => (await service.dispatch("group.preview", payload)).data;
  const confirmed = await preview();
  assert.deepEqual(confirmed.map((row) => row.id), [b.id, a.id]);
  await service.dispatch("task.update", { id: b.id, ifVersion: 1, patch: { title: "B2" } });
  await assert.rejects(service.dispatch("group.create", { ...payload, confirmed }), { code: "conflict" });
  assert.deepEqual(started, []);
  const { data } = await service.dispatch("group.create", { ...payload, confirmed: await preview() });
  assert.ok(data.startedAt);
  const deadline = Date.now() + 4000;
  while (!service.snapshot().settings.executionGroups[0].finishedAt && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
  await engine.waitForIdle();
  assert.ok(service.snapshot().settings.executionGroups[0].finishedAt);
  assert.deepEqual(started, ["B2", "A"]);
});

test("changing a task after confirmation prevents unattended execution even if its new version is supplied", async (t) => {
  const { service, a } = await setup(t);
  const engine = new ExecutionEngine({ service, backend: { start: () => assert.fail("must not dispatch") } });
  service.executionEngine = engine;
  const payload = { title: "Pending", policy: "parallel", workspaceId: "inbox", run: true };
  const confirmed = (await service.dispatch("group.preview", payload)).data;
  const group = (await service.dispatch("group.create", { ...payload, confirmed })).data;
  await service.dispatch("task.update", { id: a.id, ifVersion: a.version, patch: { prompt: "different work" } });
  const [plan] = (await service.dispatch("group.plan", {})).data;
  assert.deepEqual(plan.blocked[0], { taskId: a.id, reason: "task_changed" });
  await assert.rejects(engine.startTask(a.id, { groupId: group.id, ifVersion: a.version + 1 }), { code: "conflict" });
});

test("group.create persists an execution group in ledger settings; group.update/cancel and plan work", async (t) => {
  const { service, a, b } = await setup(t);
  const created = await service.dispatch("group.create", { title: "My serial group", policy: "serial", taskIds: [a.id, b.id], gateOn: "done", maxConcurrency: 2, onFailure: "continue" });
  assert.equal(created.data.policy, "serial"); assert.deepEqual(created.data.taskIds, [a.id, b.id]);
  assert.equal(created.data.gateOn, "done"); assert.equal(created.data.onFailure, "continue");
  assert.equal(service.snapshot().settings.executionGroups.length, 1);
  const paused = await service.dispatch("group.update", { id: created.data.id, patch: { paused: true } });
  assert.equal(paused.data.paused, true);
  const canceled = await service.dispatch("group.cancel", { id: created.data.id });
  assert.equal(canceled.data.paused, true); assert.equal(typeof canceled.data.cancelledAt, "number");
  const plan = (await service.dispatch("group.plan", {})).data;
  assert.equal(plan.length, 1); assert.equal(plan[0].state, "canceled");
  await assert.rejects(() => service.dispatch("group.create", { title: "bad", policy: "nope", taskIds: [a.id] }), (error) => error.code === "invalid-input");
  await assert.rejects(() => service.dispatch("group.create", { title: "missing", policy: "serial", taskIds: ["nope"] }), (error) => error.code === "invalid-input");
});

test("group.create with workspaceId snapshots every active task of that workspace only", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-groupcmd-ws-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const make = async (title, workspaceId, status = "todo") => (await service.dispatch("task.create", { title, workspaceId, status })).data;
  const a1 = await make("A1", "ws-a");
  const b1 = await make("B1", "ws-b");
  const a2 = await make("A2", "ws-a");
  const a3 = await make("A3", "ws-a", "backlog");
  const a4 = await make("A4", "ws-a");
  await service.dispatch("task.delete", { id: a4.id, ifVersion: a4.version });
  const a5 = await make("A5", "ws-a");
  let moved = (await service.dispatch("task.move", { id: a5.id, ifVersion: a5.version, to: "canceled" })).data;
  assert.equal(moved.status, "canceled");

  const created = await service.dispatch("group.create", { title: "ws-a serial", policy: "serial", workspaceId: "ws-a" });
  assert.equal(created.data.workspaceId, "ws-a");
  assert.deepEqual(created.data.taskIds, [a1.id, a2.id, a3.id]);
  assert.equal(created.data.taskIds.includes(b1.id), false, "tasks from other workspaces are excluded");

  const parallel = await service.dispatch("group.create", { title: "ws-b parallel", policy: "parallel", workspaceId: "ws-b" });
  assert.deepEqual(parallel.data.taskIds, [b1.id]);

  await assert.rejects(
    () => service.dispatch("group.create", { title: "empty", policy: "serial", workspaceId: "ws-empty" }),
    (error) => error.code === "invalid-input",
  );
});

test("group preview and run follow the selected board lane sort order", async (t) => {
  const { service, a, b } = await setup(t);
  await service.store.mutate("sort fixture", (draft) => {
    const row = (id) => draft.tasks.find((candidate) => candidate.id === id);
    // Updated/priority order is A then B; title order is B ("Alpha") then A ("Zulu").
    Object.assign(row(a.id), { title: "Zulu", priority: "P0", updatedAt: 300 });
    Object.assign(row(b.id), { title: "Alpha", priority: "P3", updatedAt: 100 });
  });
  const started = [];
  const engine = new ExecutionEngine({ service, backend: { async start({ task }) {
    started.push(task.title);
    return { sessionId: task.id, completion: Promise.resolve({ ok: true }) };
  } } });
  service.executionEngine = engine;
  const dispose = startGroupRunner(service, engine);
  t.after(dispose);
  const payload = { title: "Sorted", policy: "serial", workspaceId: "inbox", run: true, sortBy: "title" };
  const confirmed = (await service.dispatch("group.preview", payload)).data;
  assert.deepEqual(confirmed.map((row) => row.id), [b.id, a.id]);
  const { data } = await service.dispatch("group.create", { ...payload, confirmed });
  assert.deepEqual(data.taskIds, [b.id, a.id]);
  const deadline = Date.now() + 4000;
  while (!service.snapshot().settings.executionGroups[0].finishedAt && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
  await engine.waitForIdle();
  assert.deepEqual(started, ["Alpha", "Zulu"]);
});
