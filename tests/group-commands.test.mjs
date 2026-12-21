import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-groupcmd-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const a = (await service.dispatch("task.create", { title: "A", status: "todo" })).data;
  const b = (await service.dispatch("task.create", { title: "B", status: "todo" })).data;
  return { service, a, b };
}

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
