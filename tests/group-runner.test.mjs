import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { ExecutionEngine } from "../lib/host/execution.js";
import { createGroup, readExecutionGroups } from "../lib/host/execution-group.js";
import { startGroupRunner } from "../lib/host/group-runner.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

async function setup(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-group-runner-"));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store });
  await service.init();
  const runs = [];
  const engine = new ExecutionEngine({
    service, maxConcurrent: 3, ...options,
    workspacePathForTask: () => home,
    gitIsolation: {
      prepare: async (task) => ({ root: path.join(home, task.id), fields: {}, note: "test worktree" }),
      collect: async () => undefined,
    },
    backend: {
      async start({ task, executionId }) {
        const { promise, resolve } = Promise.withResolvers();
        runs.push({ taskId: task.id, executionId, finish: resolve });
        return { sessionId: `test-${executionId}`, completion: promise };
      },
    },
  });
  service.executionEngine = engine;
  let dispose;
  function start() {
    dispose?.();
    dispose = startGroupRunner(service, engine);
    return dispose;
  }
  t.after(() => { dispose?.(); fs.rmSync(home, { recursive: true, force: true }); });
  const task = (id) => service.snapshot().tasks.find((row) => row.id === id);
  const group = (id) => readExecutionGroups(service.snapshot()).find((row) => row.id === id);
  const add = async (title, patch = {}) => (await service.dispatch("task.create", {
    title, status: "todo", workspaceId: "ws", ...patch,
  })).data.id;
  async function seed(id, taskIds, patch = {}) {
    const row = createGroup({ id, taskIds, title: id, policy: "serial", workspaceId: "ws", startedAt: Date.now(), ...patch });
    await store.mutate("seed", (draft) => { (draft.settings.executionGroups ??= []).push(row); });
  }
  async function until(check) {
    if (check()) return;
    const { promise, resolve, reject } = Promise.withResolvers();
    const off = service.subscribe(() => { if (check()) resolve(); });
    const timeout = setTimeout(() => reject(new Error(`Timed out: ${check}`)), 3000);
    try { await promise; } finally { off(); clearTimeout(timeout); }
  }
  return { service, engine, start, runs, task, group, add, seed, until };
}

test("startup only drives opted-in groups; pause, cancel and dispose prevent further dispatch", async (t) => {
  const { service, engine, start, runs, task, add, seed, until } = await setup(t);
  await seed("legacy", [await add("planned")], { startedAt: undefined });
  await seed("closed", [await add("closed")], { finishedAt: 1 });
  await seed("canceled", [await add("canceled")], { cancelledAt: 1 });
  const a = await add("A"), b = await add("B");
  await seed("opted", [a, b], { paused: true });
  const before = service.revision;
  const dispose = start();
  await setImmediate();
  assert.equal(service.revision, before);
  assert.equal(engine.busy, false);
  await service.dispatch("group.update", { id: "opted", patch: { paused: false } });
  await until(() => task(a).status === "in_progress");
  assert.equal(task(a).executions[0].groupId, "opted");
  await service.dispatch("group.cancel", { id: "opted" });
  runs[0].finish({ ok: true });
  await engine.waitForIdle();
  dispose();
  await seed("later", [await add("later")]);
  await setImmediate();
  assert.deepEqual(runs.map((run) => run.taskId), [a]);
});

test("run:true uses the confirmed snapshot, rechecks blockers and passes the current task version", async (t) => {
  const { service, engine, start, runs, task, group, add, until } = await setup(t);
  const a = await add("A"), b = await add("B");
  await add("other", { workspaceId: "other" });
  await service.store.mutate("old attempt", (draft) => {
    draft.tasks[0].executions.push({ id: "old", outcome: "failed", queuedAt: 1 });
  });
  const starts = t.mock.method(engine, "startTask");
  start();
  const confirmed = (await service.dispatch("group.preview", { workspaceId: "ws" })).data;
  const { id } = (await service.dispatch("group.create", {
    title: "confirmed", workspaceId: "ws", policy: "serial", run: true, confirmed,
  })).data;
  await until(() => task(a).status === "in_progress");
  await add("later");
  await service.dispatch("task.update", { id: b, ifVersion: task(b).version, patch: { blocked: true } });
  runs[0].finish({ ok: true });
  await engine.waitForIdle();
  assert.equal(starts.mock.callCount(), 1);
  const unblocked = await service.dispatch("task.update", { id: b, ifVersion: task(b).version, patch: { blocked: false } });
  await until(() => task(b).status === "in_progress");
  assert.deepEqual(starts.mock.calls[1].arguments, [b, { ifVersion: unblocked.data.version, groupId: id }]);
  runs[1].finish({ ok: true });
  await until(() => group(id).finishedAt !== undefined);
  assert.equal(starts.mock.callCount(), 2);
});

test("queued cards reserve workspace slots before the backend changes todo to in_progress", async (t) => {
  const { service, engine, start, runs, task, add, seed, until } = await setup(t);
  const outside = await add("manual"), a = await add("A"), b = await add("B", { workspaceId: "other" });
  await seed("first", [a]);
  await seed("second", [b], { workspaceId: "other" });
  await service.store.mutate("queued", (draft) => {
    draft.tasks.find((row) => row.id === outside).executions.push({ id: "manual", outcome: "queued" });
  });
  start();
  await until(() => task(b).status === "in_progress");
  assert.equal(task(a).executions.length, 0);
  await engine.stop("manual");
  await until(() => task(a).status === "in_progress");
  assert.deepEqual(runs.map((run) => run.taskId), [b, a]);
  for (const run of runs) run.finish({ ok: true });
  await engine.waitForIdle();
  await until(() => readExecutionGroups(service.snapshot()).every((row) => row.finishedAt !== undefined));
});

test("a strict serial group waits for acceptance, seals once and stays closed after a return", async (t) => {
  const { service, engine, start, runs, task, group, add, seed, until } = await setup(t);
  const a = await add("A"), b = await add("B");
  await seed("strict", [a, b], { gateOn: "done" });
  start();
  await until(() => task(a).status === "in_progress");
  runs[0].finish({ ok: true });
  await engine.waitForIdle();
  assert.equal(task(a).status, "in_review");
  assert.equal(task(b).executions.length, 0);
  await service.dispatch("task.accept", { id: a, ifVersion: task(a).version });
  await until(() => task(b).status === "in_progress");
  runs[1].finish({ ok: true });
  await engine.waitForIdle();
  assert.equal(group("strict").finishedAt, undefined);
  await service.dispatch("task.accept", { id: b, ifVersion: task(b).version });
  await until(() => typeof group("strict").finishedAt === "number");
  const closed = service.revision;
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "todo" });
  start();
  await setImmediate();
  assert.equal(service.revision, closed + 1);
  assert.equal(engine.busy, false);
  assert.equal(runs.length, 2);
});

test("parallel dispatch respects live settings, unisolated slots, dependencies and the group cap", async (t) => {
  const { service, engine, start, runs, task, group, add, seed, until } = await setup(t);
  const a = await add("A"), b = await add("B"), c = await add("C", { isolation: "worktree" });
  const d = await add("D", { isolation: "worktree" });
  await service.dispatch("task.update", { id: c, ifVersion: task(c).version, patch: { blockedBy: [a] } });
  await service.dispatch("settings.update", { patch: { maxConcurrent: 1 } });
  await seed("batch", [a, b, c, d], { policy: "parallel", maxConcurrency: 2 });
  start();
  await until(() => task(a).status === "in_progress");
  assert.equal(engine.queuedCount, 0);
  await service.dispatch("settings.update", { patch: { maxConcurrent: 3 } });
  await until(() => task(d).status === "in_progress");
  assert.deepEqual(runs.map((run) => run.taskId), [a, d]);
  runs[1].finish({ ok: true });
  await until(() => task(d).status === "in_review");
  runs[0].finish({ ok: true });
  await until(() => task(b).status === "in_progress" && task(c).status === "in_progress");
  for (const run of runs.slice(2)) run.finish({ ok: true });
  await until(() => group("batch").finishedAt !== undefined);
  assert.equal(runs.length, 4);
});

test("a stopped run is never re-enqueued, even under continue or after restarting the runner", async (t) => {
  const { engine, start, runs, task, add, seed, until } = await setup(t);
  const a = await add("A"), b = await add("B");
  await seed("once", [a, b], { policy: "parallel", onFailure: "continue", maxConcurrency: 1 });
  start();
  await until(() => task(a).status === "in_progress");
  await engine.stop(runs[0].executionId);
  await until(() => task(b).status === "in_progress");
  start();
  runs[1].finish({ ok: true });
  await engine.waitForIdle();
  assert.equal(task(a).status, "todo");
  assert.equal(task(a).executions.length, 1);
  assert.equal(task(a).executions[0].outcome, "canceled");
});

for (const onFailure of ["halt", "continue"]) {
  test(`a failed card is not retried and independent work follows ${onFailure}`, async (t) => {
    const { engine, start, runs, task, add, seed, until } = await setup(t);
    const a = await add("A"), b = await add("B");
    await seed("once", [a, b], { policy: "parallel", maxConcurrency: 1, onFailure });
    start();
    await until(() => task(a).status === "in_progress");
    runs[0].finish({ ok: false, error: "permission denied" });
    if (onFailure === "continue") {
      await until(() => task(b).status === "in_progress");
      runs[1].finish({ ok: true });
    }
    await engine.waitForIdle();
    assert.equal(task(b).executions.length, onFailure === "halt" ? 0 : 1);
    assert.equal(task(a).executions.length, 1);
  });
}

test("cancel during backoff suppresses the automatic retry", async (t) => {
  let fire;
  const { service, engine, start, runs, task, add, seed, until } = await setup(t, {
    retryPolicy: {}, scheduleTimer: (callback) => { fire = callback; },
  });
  const a = await add("A");
  await seed("stop", [a]);
  start();
  await until(() => task(a).status === "in_progress");
  runs[0].finish({ ok: false, error: "503" });
  await engine.waitForIdle();
  await service.dispatch("group.cancel", { id: "stop" });
  fire();
  await until(() => task(a).waitingForHuman);
  assert.equal(task(a).executions[0].nextRetryAt, undefined);
  assert.equal(runs.length, 1);
});

test("automatic retries stay with the engine and resume the serial gate on success", async (t) => {
  let fire;
  const { engine, start, runs, task, group, add, seed, until } = await setup(t, {
    retryPolicy: {}, scheduleTimer: (callback) => { fire = callback; },
  });
  const a = await add("A"), b = await add("B");
  await seed("retry", [a, b]);
  start();
  await until(() => task(a).status === "in_progress");
  runs[0].finish({ ok: false, error: "503" });
  await engine.waitForIdle();
  assert.equal(typeof task(a).executions[0].nextRetryAt, "number");
  assert.equal(runs.length, 1);
  fire();
  await until(() => task(a).executions[1]?.outcome === "running");
  assert.equal(task(a).executions[1].groupId, "retry");
  runs[1].finish({ ok: true });
  await until(() => task(b).status === "in_progress");
  runs[2].finish({ ok: true });
  await until(() => group("retry").finishedAt !== undefined);
  assert.deepEqual(runs.map((run) => run.taskId), [a, a, b]);
});
