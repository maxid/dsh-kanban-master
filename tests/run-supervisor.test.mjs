import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { RunSupervisor } from "../lib/host/run-supervisor.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-run-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => 5000 });
  await service.init();
  return service;
}

async function seedRunning(service, id, execution = {}, lease) {
  const task = (await service.dispatch("task.create", { title: id, status: "todo" })).data;
  await service.store.mutate("seed-running", (draft) => {
    const target = draft.tasks.find((row) => row.id === task.id);
    target.status = "in_progress"; target.claimedBy = "sess-old"; target.claimedAt = 100; target.updatedAt = 100;
    target.executions = [{ id: "e-" + id, outcome: "running", attempt: 1, continuationRound: 0, sessionId: "sess-old", startedAt: 100, ...execution }];
    if (lease) target.executions[0].lease = lease;
  });
  return { taskId: task.id, executionId: "e-" + id };
}

test("expired-lease running run is interrupted with audit and no longer leaves the task stuck", async (t) => {
  const service = await setup(t);
  const now = 1_000_000;
  const { taskId, executionId } = await seedRunning(service, "expired", {}, { id: "lease-old", ownerInstance: "dead-host", acquiredAt: 1, heartbeatAt: 1, expiresAt: now - 100, generation: 1 });
  const supervisor = new RunSupervisor({ service, ownerInstance: "new-host", now: () => now, backend: { isAlive: () => false } });
  const report = await supervisor.reconcile();
  assert.deepEqual(report.interrupted, [executionId]);
  const task = service.snapshot().tasks.find((row) => row.id === taskId);
  assert.equal(task.executions[0].outcome, "interrupted");
  assert.equal(task.executions[0].lease, undefined);
  assert.equal(task.claimedBy, undefined);
  assert.equal(task.waitingForHuman, true);
  assert.ok(task.history.some((entry) => entry.kind === "run_interrupted" && entry.note.includes(executionId)));
});

test("a live agent is adopted without a second dispatch; an active foreign lease skips reconciliation", async (t) => {
  const service = await setup(t);
  const now = 1_000_000;
  const { taskId, executionId } = await seedRunning(service, "adopt", { sessionId: "live-session" });
  const calls = [];
  const backend = { isAlive: async (sessionId) => sessionId === "live-session", start: async (request) => { calls.push(request); throw new Error("must not start"); } };
  const supervisor = new RunSupervisor({ service, ownerInstance: "host-b", now: () => now, backend });
  const report = await supervisor.reconcile();
  assert.deepEqual(report.adopted, [executionId]);
  const task = service.snapshot().tasks.find((row) => row.id === taskId);
  assert.equal(task.executions[0].outcome, "running");
  assert.equal(task.executions[0].lease.ownerInstance, "host-b");
  assert.equal(task.executions[0].lease.expiresAt, now + 30_000);
  assert.equal(task.claimedBy, "sess-old");
  assert.equal(calls.length, 0);
  assert.ok(task.history.some((entry) => entry.kind === "run_adopted"));
  // A second host sees the fresh lease as busy and does not interrupt/adopt it.
  const other = new RunSupervisor({ service, ownerInstance: "host-c", now: () => now, backend });
  await other.acquire(executionId); // foreign live lease remains owned by host-b
  assert.equal(service.snapshot().tasks.find((row) => row.id === taskId).executions[0].lease.ownerInstance, "host-b");
});

test("two concurrent lease acquisitions yield one owner; heartbeat only for owner; graceful shutdown interrupts", async (t) => {
  const service = await setup(t);
  const now = 500_000;
  const { taskId, executionId } = await seedRunning(service, "lease");
  const a = new RunSupervisor({ service, ownerInstance: "host-a", now: () => now, backend: { isAlive: () => true } });
  const b = new RunSupervisor({ service, ownerInstance: "host-b", now: () => now, backend: { isAlive: () => true } });
  const results = await Promise.all([a.acquire(executionId), b.acquire(executionId)]);
  assert.equal(results.filter(Boolean).length, 1);
  const winner = results[0] ? a : b, loser = results[0] ? b : a;
  assert.equal(await winner.heartbeat(executionId), true);
  assert.equal(await loser.heartbeat(executionId), false);
  assert.equal(await loser.acquire(executionId), false);
  await loser.reconcile();
  assert.equal(service.snapshot().tasks.find((row) => row.id === taskId).executions[0].outcome, "running");

  const shutdown = await winner.shutdown();
  assert.deepEqual(shutdown, [executionId]);
  const task = service.snapshot().tasks.find((row) => row.id === taskId);
  assert.equal(task.executions[0].outcome, "interrupted");
  assert.equal(task.executions[0].lease, undefined);
  assert.equal(task.history.some((entry) => entry.kind === "run_shutdown_interrupted"), true);
});

test("auto-resume stays within budget; canceled runs are untouched; DSH session-auto-resume defers our resumer", async (t) => {
  const service = await setup(t);
  const now = 2_000_000;
  const one = await seedRunning(service, "one");
  const two = await seedRunning(service, "two");
  // A canceled run must never be auto-resumed.
  const canceled = (await service.dispatch("task.create", { title: "canceled", status: "todo" })).data;
  await service.store.mutate("seed-canceled", (draft) => {
    const target = draft.tasks.find((row) => row.id === canceled.id);
    target.executions = [{ id: "e-canceled", outcome: "canceled", attempt: 1, sessionId: "s-c" }];
  });
  const resumeCalls = [];
  const engine = { resume: async (executionId) => { resumeCalls.push(executionId); return { executionId: "new", state: "queued" }; } };
  const supervisor = new RunSupervisor({ service, engine, now: () => now, backend: { isAlive: () => false }, maxAutoResumes: 1 });
  const report = await supervisor.reconcile({ autoResume: true });
  assert.equal(report.interrupted.length, 2);
  assert.equal(report.resumed.length, 1);
  assert.equal(resumeCalls.length, 1);
  assert.equal(service.snapshot().tasks.find((row) => row.id === canceled.id).executions[0].outcome, "canceled");

  await service.store.mutate("reset-for-deferred", (draft) => {
    for (const target of draft.tasks) for (const execution of target.executions) {
      if (execution.id === one.executionId || execution.id === two.executionId) { execution.outcome = "running"; delete execution.lease; }
    }
  });
  const deferred = new RunSupervisor({ service, engine, now: () => now, backend: { isAlive: () => false }, maxAutoResumes: 1, sessionAutoResume: true });
  const report2 = await deferred.reconcile({ autoResume: true });
  assert.equal(report2.resumed.length, 0);
  assert.equal(resumeCalls.length, 1, "DSH owns resume when session-auto-resume is enabled");
  const all = service.snapshot().tasks.flatMap((row) => row.history ?? []);
  assert.ok(all.some((entry) => entry.kind === "auto_resume_deferred"));
  assert.ok([one.executionId, two.executionId].every((id) => service.snapshot().tasks.some((row) => row.executions.some((e) => e.id === id && (e.outcome === "interrupted" || e.outcome === "running")))));
});

test("reconcile awaits service readiness when attached before any HTTP request", async (t) => {
  const service = await setup(t);
  const { taskId, executionId } = await seedRunning(service, "unloaded", {}, { id: "lease-old", ownerInstance: "dead-host", acquiredAt: 1, heartbeatAt: 1, expiresAt: 999, generation: 1 });
  // Simulate a freshly constructed TaskCenterService that has not called ready()/init() yet.
  const { LedgerStore } = await import("../lib/host/ledger-store.js");
  const service2 = new (await import("../lib/host/task-center.js")).TaskCenterService({ store: new LedgerStore({ filePath: service.store.filePath }), now: () => 5000 });
  const supervisor = new RunSupervisor({ service: service2, ownerInstance: "new-host", now: () => 1000, backend: { isAlive: () => false } });
  const report = await supervisor.reconcile();
  assert.deepEqual(report.interrupted, [executionId]);
  assert.equal((await service2.getTask(taskId)).data.executions[0].outcome, "interrupted");
});
