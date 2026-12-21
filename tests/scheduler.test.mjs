import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import {
  SchedulerService,
  applyPeriodicCompletion,
  nextCronTime,
  parseCron,
  parseRunAt,
} from "../lib/host/scheduler.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, ms = 3000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await predicate()) return; await tick(); }
  throw new Error("condition not reached");
}

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-scheduler-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => 0 });
  await service.init();
  const create = async (title, execution) => (await service.dispatch("task.create", {
    title, status: "todo", workspaceId: "ws-a", execution,
  })).data;
  return { service, create };
}

function recorder() {
  const calls = [];
  return { calls, dispatch: async (id) => { calls.push(id); } };
}

test("cron parsing accepts five fields and computed next times are local-time correct", () => {
  const match = parseCron("*/15 9-17 * * 1-5");
  assert.ok(match);
  assert.equal(parseCron("bad cron"), null);
  assert.equal(parseCron("0 0 * *"), null);
  assert.equal(parseCron("60 0 * * *"), null);
  const base = new Date(2026, 0, 5, 10, 7, 30).getTime(); // Monday 2026-01-05
  assert.equal(nextCronTime(match, base), new Date(2026, 0, 5, 10, 15, 0).getTime());
  assert.equal(nextCronTime(parseCron("* * * * *"), base), new Date(2026, 0, 5, 10, 8, 0).getTime());
  assert.equal(nextCronTime(parseCron("0 9 * * 7"), new Date(2026, 0, 3, 10, 0, 0).getTime()) % 86_400_000,
    new Date(2026, 0, 4, 9, 0, 0).getTime() % 86_400_000, "7 is Sunday");
  assert.equal(parseRunAt("2026-01-05T10:00:00.000Z"), Date.parse("2026-01-05T10:00:00.000Z"));
  assert.equal(parseRunAt("nope"), null);
});

test("invalid schedules fail at creation and blocking a due task keeps the schedule without churning backups", async (t) => {
  const { service, create } = await setup(t);
  for (const options of [{ cron: "invalid" }, { runAt: "never" }, {}, { cron: "* * * * *", runAt: 1 }]) {
    await assert.rejects(create("Bad", { mode: "scheduled", ...options }), { code: "invalid-input" });
  }
  const task = await create("Hold", { mode: "scheduled", runAt: 5000 });
  const block = (blocked, ifVersion) => service.dispatch("task.update", { id: task.id, ifVersion, patch: { blocked } });
  await block(true, task.version);
  const rec = recorder();
  const scheduler = new SchedulerService({ service, dispatch: rec.dispatch });
  const before = service.revision;
  await scheduler.tick(4000);
  assert.equal(service.revision, before);
  await scheduler.tick(5000);
  await scheduler.tick(6000);
  assert.deepEqual(rec.calls, []);
  assert.equal(service.revision, before + 1);
  await block(false, task.version + 1);
  await scheduler.tick(7000);
  assert.deepEqual(rec.calls, [task.id]);
});

test("a one-shot runAt fires once when due and is consumed; no duplicate after restart", async (t) => {
  const { service, create } = await setup(t);
  const now = Date.now();
  const task = await create("one-shot", { mode: "scheduled", runAt: now + 1_000 });
  const rec = recorder();
  const scheduler = new SchedulerService({ service, dispatch: rec.dispatch, now: () => now, skipAfterMs: 60_000 });
  await scheduler.tick(now);
  assert.deepEqual(rec.calls, []);
  const result = await scheduler.tick(now + 1_000);
  assert.deepEqual(result.dispatched, [task.id]);
  assert.deepEqual(rec.calls, [task.id]);
  let after = (await service.getTask(task.id)).data;
  assert.equal(after.execution.mode, "claim");
  assert.equal(after.execution.runAt, undefined);
  assert.equal(after.execution.lastRunAt, now + 1_000);
  // New scheduler instance after restart: the spent runAt must not fire again.
  const scheduler2 = new SchedulerService({ service, dispatch: rec.dispatch, now: () => now, skipAfterMs: 60_000 });
  assert.deepEqual((await scheduler2.tick(now + 5_000)).dispatched, []);
  assert.equal(rec.calls.length, 1);
  after = (await service.getTask(task.id)).data;
  assert.equal(after.execution.lastRunAt, now + 1_000);
});

test("a missed one-shot window is skipped, recorded visibly on the task, and never dispatched", async (t) => {
  const { service, create } = await setup(t);
  const now = 1_800_000_000_000;
  const task = await create("missed", { mode: "scheduled", runAt: now - 61_000 });
  const rec = recorder();
  const scheduler = new SchedulerService({ service, dispatch: rec.dispatch, now: () => now, skipAfterMs: 60_000 });
  const result = await scheduler.tick(now);
  assert.deepEqual(result.skipped, [task.id]);
  assert.deepEqual(rec.calls, []);
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.execution.lastSkipReason, "missed-window");
  assert.equal(after.execution.lastSkipAt, now);
  assert.equal(after.execution.runAt, undefined);
  assert.ok(after.comments.some((comment) => String(comment.body).includes("missed-window")));
  assert.equal((await scheduler.tick(now)).dispatched.length, 0);
});

test("a periodic cron advances nextRunAt, dispatches once per due window, and survives restart", async (t) => {
  const { service, create } = await setup(t);
  const now = new Date(2026, 2, 2, 10, 7, 30).getTime();
  const task = await create("cron", { mode: "scheduled", cron: "*/5 * * * *", nextRunAt: now - 1_000 });
  const rec = recorder();
  const scheduler = new SchedulerService({ service, dispatch: rec.dispatch, now: () => now, skipAfterMs: 60_000 });
  const first = await scheduler.tick(now);
  assert.deepEqual(first.dispatched, [task.id]);
  let after = (await service.getTask(task.id)).data;
  const tenTen = new Date(2026, 2, 2, 10, 10, 0).getTime();
  assert.equal(after.execution.nextRunAt, tenTen);
  assert.equal(after.execution.lastRunAt, now);

  // Same host tick again: not due, no duplicate.
  assert.deepEqual((await scheduler.tick(now)).dispatched, []);
  // Restart (fresh scheduler) before the next window, then at the next window.
  const scheduler2 = new SchedulerService({ service, dispatch: rec.dispatch, now: () => now, skipAfterMs: 60_000 });
  assert.deepEqual((await scheduler2.tick(now)).dispatched, []);
  const second = await scheduler2.tick(tenTen + 500);
  assert.deepEqual(second.dispatched, [task.id]);
  assert.equal(rec.calls.length, 2);
  after = (await service.getTask(task.id)).data;
  assert.equal(after.execution.nextRunAt, new Date(2026, 2, 2, 10, 15, 0).getTime());
});

test("canceled/archived/trashed tasks are not dispatched; a dispatch error is recorded and retried at the next cron-window", async (t) => {
  const { service, create } = await setup(t);
  const now = new Date(2026, 2, 2, 10, 7, 30).getTime();
  const canceled = await create("canceled", { mode: "scheduled", runAt: now - 100 });
  const archived = await create("archived", { mode: "scheduled", runAt: now - 100 });
  await service.store.mutate("status-test", (draft) => {
    draft.tasks.find((task) => task.id === canceled.id).status = "canceled";
    draft.tasks.find((task) => task.id === archived.id).status = "archived";
  });
  let throwOnce = true;
  const calls = [];
  const scheduler = new SchedulerService({ service, dispatch: async (id) => {
    calls.push(id);
    if (throwOnce) { throwOnce = false; throw new Error("backend unavailable"); }
  }, now: () => now, skipAfterMs: 60_000 });
  assert.deepEqual((await scheduler.tick(now)).dispatched, []);
  assert.deepEqual(calls, []);

  const retryable = await create("retryable", { mode: "scheduled", due: undefined, runAt: now - 100 });
  const result = await scheduler.tick(now);
  assert.deepEqual(result.errors, [retryable.id]);
  assert.deepEqual(calls, [retryable.id]);
  const after = (await service.getTask(retryable.id)).data;
  assert.equal(after.execution.mode, "claim", "the one-shot runAt was consumed even after a dispatch error");
  assert.equal(after.execution.lastSkipReason, "dispatch-failed");
  assert.match(after.execution.lastError, /backend unavailable/);
});

test("periodic completion rearm returns the same task to todo and spawn creates one successor", async (t) => {
  const { service, create } = await setup(t);
  const now = new Date(2026, 2, 2, 10, 7, 30).getTime();
  const a = await create("rearm", { mode: "scheduled", cron: "*/5 * * * *", nextRunAt: now, periodicCompletion: "rearm" });
  await service.store.mutate("test", (draft) => { applyPeriodicCompletion(draft, a.id, "exec-a", true, now); });
  const rearmed = (await service.getTask(a.id)).data;
  assert.equal(rearmed.status, "todo");
  assert.equal(rearmed.execution.nextRunAt, new Date(2026, 2, 2, 10, 10, 0).getTime());
  assert.equal(rearmed.execution.lastHandledExecutionId, "exec-a");
  await service.store.mutate("test", (draft) => { applyPeriodicCompletion(draft, a.id, "exec-a", true, now); });
  assert.equal(service.snapshot().tasks.length, 1, "same execution id must not rearm/spawn twice");

  const b = await create("spawn", { mode: "scheduled", cron: "*/5 * * * *", nextRunAt: now, periodicCompletion: "spawn" });
  await service.store.mutate("test", (draft) => { applyPeriodicCompletion(draft, b.id, "exec-b", true, now); });
  const source = (await service.getTask(b.id)).data;
  assert.equal(source.status, "in_review");
  assert.equal(source.execution.mode, "claim");
  assert.equal(service.snapshot().tasks.length, 3);
  const successor = service.snapshot().tasks.find((task) => task.id !== a.id && task.id !== b.id);
  assert.ok(successor);
  assert.equal(successor.status, "todo");
  assert.equal(successor.execution.mode, "scheduled");
  assert.equal(successor.execution.cron, "*/5 * * * *");
  assert.equal(successor.execution.nextRunAt, new Date(2026, 2, 2, 10, 10, 0).getTime());
  assert.deepEqual(successor.executions, []);
  assert.equal(successor.id === source.id, false);
  await service.store.mutate("test", (draft) => { applyPeriodicCompletion(draft, b.id, "exec-b", true, now); });
  assert.equal(service.snapshot().tasks.length, 3, "duplicate spawn is prevented by lastHandledExecutionId");
});

test("a one-shot scheduler dispatch enters the ExecutionEngine FIFO queue with the session backend", async (t) => {
  const { service, create } = await setup(t);
  const now = Date.now();
  const task = await create("one-shot to engine", { mode: "scheduled", runAt: now - 100 });
  let calls = 0;
  const requests = [];
  const backend = {
    async start(request) {
      requests.push(request); calls += 1;
      const deferred = Promise.withResolvers();
      return { sessionId: "sched-session-1", completion: deferred.promise, cancel: async () => {}, resolve: deferred.resolve };
    },
    isAlive: () => false,
  };
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1, now: () => now });
  const scheduler = new SchedulerService({ service, dispatch: (id) => engine.startTask(id), now: () => now, skipAfterMs: 60_000 });
  const result = await scheduler.tick(now);
  assert.deepEqual(result.dispatched, [task.id]);
  await until(() => requests.length === 1);
  await until(async () => (await service.getTask(task.id)).data.status === "in_progress");
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.claimedBy, "sched-session-1");
  assert.equal(after.executions.some((execution) => execution.outcome === "running"), true);
});
