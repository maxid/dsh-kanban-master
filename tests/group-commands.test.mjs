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
