import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-continue-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const created = (await service.dispatch("task.create", { title: "retry continue", status: "todo" })).data;
  await service.store.mutateTask(created.id, 1, "seed failure", (task) => {
    task.status = "in_progress"; task.waitingForHuman = true; task.waitingReason = "retry exhausted";
    task.retryState = { transientRetries: 3, continuationRound: 5, noProgressStreak: 2 };
    task.executions = [{ id: "e-failed", outcome: "failed", attempt: 1, errorMessage: "429", errorCategory: "transient" }];
    task.version = 2;
  });
  return { service, id: created.id };
}

test("task.retry_continue resets retry budgets, clears waitingForHuman and audits without engine", async (t) => {
  const { service, id } = await setup(t);
  const out = await service.dispatch("task.retry_continue", { id, ifVersion: 2 });
  assert.equal(out.data.resumed, false);
  assert.equal(out.data.waitingForHuman, false);
  assert.equal(out.data.retryState.transientRetries, 0);
  assert.equal(out.data.retryState.continuationRound, 0);
  assert.equal(out.data.retryState.noProgressStreak, 0);
  assert.equal(out.data.retryState.lastResetAt !== undefined, true);
  assert.ok(out.data.history.some((entry) => entry.kind === "retry_budget_reset"));
  await assert.rejects(() => service.dispatch("task.retry_continue", { id, ifVersion: 2 }), (error) => error.code === "revision-conflict" || /version/.test(error.message));
});

test("task.retry_continue calls engine.retry on the previous failed execution after resetting", async (t) => {
  const { service, id } = await setup(t);
  const calls = [];
  service.executionEngine = { async retry(executionId) { calls.push(executionId); return { executionId: "e-new", state: "queued" }; } };
  const out = await service.dispatch("task.retry_continue", { id, ifVersion: 2 });
  assert.deepEqual(calls, ["e-failed"]);
  assert.equal(out.data.resumed, true); assert.equal(out.data.executionId, "e-new");
  assert.equal(out.data.waitingForHuman, false);
});

test("task.retry_continue requeues a stopped/canceled card with a reset budget", async (t) => {
  const { service, id } = await setup(t);
  const calls = [];
  service.executionEngine = { async retry(executionId) { calls.push(executionId); return { executionId: "e-requeued", state: "queued" }; } };
  await service.store.mutate("mark stopped", (draft) => {
    const task = draft.tasks.find((candidate) => candidate.id === id);
    task.waitingForHuman = false; delete task.waitingReason;
    task.retryState = { transientRetries: 3, continuationRound: 2, noProgressStreak: 1 };
    task.executions = [{ id: "e-canceled", outcome: "canceled", attempt: 1 }];
  });
  const out = await service.dispatch("task.retry_continue", { id, ifVersion: 2 });
  assert.deepEqual(calls, ["e-canceled"]);
  assert.equal(out.data.resumed, true);
  assert.equal(out.data.waitingForHuman, false);
  assert.equal(out.data.retryState.transientRetries, 0);
  assert.equal(out.data.retryState.continuationRound, 0);
  assert.equal(out.data.retryState.noProgressStreak, 0);
  assert.ok(out.data.history.some((entry) => entry.kind === "retry_budget_reset"));
});

test("task.retry_continue is only allowed when the last execution is failed/interrupted/canceled", async (t) => {
  const { service, id } = await setup(t);
  await service.store.mutate("make running", (draft) => { draft.tasks.find((task) => task.id === id).executions[0].outcome = "running"; });
  const revision = service.snapshot().tasks.find((task) => task.id === id).version;
  await assert.rejects(() => service.dispatch("task.retry_continue", { id, ifVersion: revision }), (error) => error.code === "conflict");
});
