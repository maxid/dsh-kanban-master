import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { ExecutionEngine } from "../lib/host/execution.js";
import { createGroup, readExecutionGroups } from "../lib/host/execution-group.js";
import { startGroupRunner } from "../lib/host/group-runner.js";
import { pauseRestoredWork } from "../lib/host/group-selection.js";
import { RunSupervisor } from "../lib/host/run-supervisor.js";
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
      async start({ task, executionId, resumeSessionId, prompt }) {
        const { promise, resolve } = Promise.withResolvers();
        runs.push({ taskId: task.id, executionId, finish: resolve, resumeSessionId, prompt });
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

async function setPolicy(service, policy, workspaceId = "ws") {
  const confirmed = (await service.dispatch("progress.preview", { workspaceId })).data;
  await service.dispatch("progress.update", { workspaceId, policy, confirmed });
}

test("progress serial: confirmed current cards, future drops, pause and manual stop", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t);
  const a = await add("A"), b = await add("B"), c = await add("C");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  assert.equal(runs.length, 0);
  await assert.rejects(service.dispatch("progress.update", { policy: "serial", workspaceId: "ws", confirmed: [] }), /重新核对/);
  await setPolicy(service, "serial");
  await until(() => task(a).executions.at(-1)?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  assert.equal(task(b).status, "in_progress");
  assert.equal(task(b).executions[0].outcome, "queued");
  assert.equal(runs.length, 1);
  await setPolicy(service, "manual");
  runs[0].finish({ ok: true });
  await until(() => task(a).status === "in_review");
  assert.equal(runs.length, 1);
  await service.dispatch("task.update", { id: b, ifVersion: task(b).version, patch: { waitingForHuman: true } });
  await setPolicy(service, "serial");
  assert.equal(task(b).executions[0].outcome, "queued");
  assert.equal(engine.activeCount, 0);
  await service.dispatch("task.update", { id: b, ifVersion: task(b).version, patch: { waitingForHuman: false } });
  await until(() => task(b).executions.at(-1)?.outcome === "running");
  await engine.stop(runs[1].executionId);
  assert.equal(task(b).status, "in_progress");
  assert.equal(task(b).executions.at(-1).outcome, "canceled");
  assert.equal(task(c).executions.length, 0);
  assert.deepEqual(runs.map((run) => run.taskId), [a, b]);
});

test("progress serial waits for a pending retry before starting the next task", async (t) => {
  const timers = [];
  const { service, engine, start, runs, task, add, until } = await setup(t, {
    retryPolicy: {}, scheduleTimer: (callback) => { timers.push(callback); return () => {}; },
  });
  const a = await add("A"), b = await add("B");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).status === "in_progress");
  assert.equal(task(b).executions[0].outcome, "queued");
  assert.equal(runs.length, 1);
  const previousSession = task(a).executions[0].sessionId;
  runs[0].finish({ ok: false, error: "HTTP 503 service unavailable" });
  await until(() => typeof task(a).executions[0]?.nextRetryAt === "number");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(task(a).waitingForHuman, false);
  assert.equal(task(b).executions[0].outcome, "queued");
  assert.equal(runs.length, 1, "the next serial task must wait while the retry is pending");
  timers.shift()();
  await until(() => runs.length === 2);
  assert.equal(runs[1].taskId, a);
  assert.equal(runs[1].resumeSessionId, previousSession);
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, b);
  runs[2].finish({ ok: true });
});

test("progress serial keeps later tasks queued through repeated network failures until connectivity recovers", async (t) => {
  const timers = [];
  const { service, engine, start, runs, task, add, until } = await setup(t, {
    retryPolicy: {}, now: () => 1_000_000,
    scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  const a = await add("A"), b = await add("B");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).executions[0]?.outcome === "queued");
  const dns = "NETWORK: dsh-opencode-go/deepseek-v4.1-flash: getaddrinfo ENOTFOUND opencode.ai";
  const delays = [];
  for (let i = 0; i < 4; i += 1) {
    assert.equal(runs.length, i + 1);
    runs[i].finish({ ok: false, error: dns });
    await until(() => task(a).executions.at(-1)?.errorCategory === "network"
      && typeof task(a).executions.at(-1)?.nextRetryAt === "number");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const currentA = task(a);
    assert.equal(currentA.waitingForHuman, false, "network waits never escalate to human");
    assert.equal(currentA.executions.at(-1).retryAction, "retry");
    assert.equal(currentA.executions.length, i + 1);
    assert.equal(task(b).executions.length, 1);
    assert.equal(task(b).executions[0].outcome, "queued", "later serial task stays queued during network backoff");
    assert.equal(runs.length, i + 1, "no other task starts during network backoff");
    assert.equal(timers.length, 1);
    delays.push(timers[0].delay);
    timers.shift().fn();
    if (i < 3) {
      await until(() => runs.length === i + 2);
      await until(() => task(a).executions.at(-1)?.outcome === "running");
    }
  }
  assert.deepEqual(delays, [30_000, 120_000, 600_000, 600_000]);
  await until(() => runs.length === 5);
  runs[4].finish({ ok: true });
  await until(() => runs.length === 6);
  assert.equal(runs[5].taskId, b);
  runs[5].finish({ ok: true });
  await engine.waitForIdle();
});

test("progress parallel holds new workspace work during network backoff and network retry", async (t) => {
  const timers = [];
  const { service, engine, start, runs, task, add, until } = await setup(t, {
    retryPolicy: {}, scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  const a = await add("A", { isolation: "worktree" }), b = await add("B", { isolation: "worktree" });
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "parallel");
  await until(() => task(a).executions[0]?.outcome === "running");
  runs[0].finish({ ok: false, error: "NETWORK: dsh-opencode-go/deepseek-v4.1-flash: getaddrinfo ENOTFOUND opencode.ai" });
  await until(() => task(a).executions[0]?.errorCategory === "network" && typeof task(a).executions[0]?.nextRetryAt === "number");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).executions[0]?.outcome === "queued");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(runs.length, 1, "new parallel work waits while the workspace has a pending network retry");
  assert.equal(task(b).executions[0].outcome, "queued");
  assert.equal(timers.length, 1);
  timers.shift().fn();
  await until(() => runs.length === 2);
  assert.equal(runs[1].taskId, a);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(runs.length, 2, "new parallel work still waits while the network retry is running");
  assert.equal(task(b).executions[0].outcome, "queued");
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, b);
  runs[2].finish({ ok: true });
  await engine.waitForIdle();
});

test("progress serial treats a disarmed goal as retryable and keeps the next task waiting", async (t) => {
  const timers = [];
  const { service, engine, start, runs, task, add, until } = await setup(t, {
    retryPolicy: {}, scheduleTimer: (callback) => { timers.push(callback); return () => {}; },
  });
  const a = await add("A"), b = await add("B");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).executions[0]?.outcome === "queued");
  const previousSession = task(a).executions[0].sessionId;
  runs[0].finish({ ok: false, error: "goal disarmed before completion" });
  await until(() => typeof task(a).executions[0]?.nextRetryAt === "number");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(task(a).executions[0].errorCategory, "transient");
  assert.equal(task(a).waitingForHuman, false);
  assert.equal(task(b).executions[0].outcome, "queued");
  assert.equal(runs.length, 1, "the next serial task must wait while the disarmed goal retries");
  timers.shift()();
  await until(() => runs.length === 2);
  assert.equal(runs[1].taskId, a);
  assert.equal(runs[1].resumeSessionId, previousSession);
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, b);
  runs[2].finish({ ok: true });
  await engine.waitForIdle();
});

test("terminated serial work does not block later tasks and a restored earlier task runs next in lane order", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t);
  const a = await add("A"), b = await add("B"), c = await add("C");
  await service.store.mutate("lane sort", (draft) => { draft.settings = { ...draft.settings, progressSort: "title" }; });
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version, sortBy: "title" });
  await service.dispatch("execution.start", { id: c, ifVersion: task(c).version, sortBy: "title" });
  await until(() => task(b).executions[0]?.outcome === "queued" && task(c).executions[0]?.outcome === "queued");
  const stopped = await service.dispatch("execution.stop", { executionId: runs[0].executionId });
  assert.deepEqual(stopped.data, { stopped: true });
  await until(() => runs.length === 2);
  assert.equal(task(a).executions[0].outcome, "canceled");
  assert.equal(runs[1].taskId, b, "stopping A must let the next queued task B start");
  assert.equal(task(c).executions[0].outcome, "queued");
  await service.dispatch("task.retry_continue", { id: a, ifVersion: task(a).version, sortBy: "title" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(runs.length, 2, "the restored earlier task waits for the currently running task");
  assert.equal(task(a).executions.at(-1).outcome, "queued");
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, a, "the restored earlier task runs before later queued C");
  runs[2].finish({ ok: true });
  await until(() => runs.length === 4);
  assert.equal(runs[3].taskId, c);
  runs[3].finish({ ok: true });
  await engine.waitForIdle();
});

test("a human-held serial card does not block later queued work", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t, { retryPolicy: {} });
  const a = await add("A"), b = await add("B");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).executions[0]?.outcome === "queued");
  runs[0].finish({ ok: false, error: "permission denied" });
  await until(() => task(a).waitingForHuman === true);
  await until(() => runs.length === 2);
  assert.equal(task(b).executions[0].outcome, "running");
  assert.equal(runs[1].taskId, b, "the queued task must continue after the earlier card becomes human-held");
  runs[1].finish({ ok: true });
  await engine.waitForIdle();
});

test("requeuing an earlier held serial task puts it next without deadlocking later work", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t, { retryPolicy: {} });
  const a = await add("A"), b = await add("B");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).executions[0]?.outcome === "queued");
  await service.store.mutate("continuation fixture", (draft) => {
    draft.tasks.find((row) => row.id === b).executions[0].continuationRound = 1;
  });
  runs[0].finish({ ok: false, error: "permission denied" });
  await until(() => task(a).waitingForHuman === true);
  await until(() => runs.length === 2);
  assert.equal(runs[1].taskId, b);
  await service.dispatch("task.retry_continue", { id: a, ifVersion: task(a).version });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(runs.length, 2);
  assert.equal(task(a).executions.at(-1).outcome, "queued");
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, a);
  runs[2].finish({ ok: true });
  await engine.waitForIdle();
});

test("a succeeded progress card whose status is locked does not block later serial work", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t);
  const a = await add("A"), b = await add("B");
  await service.store.mutate("succeeded fixture", (draft) => {
    draft.settings = { ...draft.settings, progressSort: "title" };
    const rowA = draft.tasks.find((row) => row.id === a);
    rowA.status = "in_progress";
    rowA.lockedFields = ["status"];
    rowA.executions.push({ id: "done", outcome: "succeeded", attempt: 1, progress: true, queuedAt: 1, startedAt: 2, endedAt: 3 });
    const rowB = draft.tasks.find((row) => row.id === b);
    rowB.status = "in_progress";
    rowB.executions.push({ id: "queued-b", outcome: "queued", attempt: 1, progress: true, queuedAt: 4 });
  });
  const preview = (await service.dispatch("progress.preview", { workspaceId: "ws" })).data;
  assert.deepEqual(preview.map((row) => row.id), [b]);
  await service.dispatch("progress.update", { workspaceId: "ws", policy: "serial", confirmed: preview });
  start();
  await engine.reconcile();
  await until(() => runs.length === 1);
  assert.equal(runs[0].taskId, b);
  runs[0].finish({ ok: true });
  await engine.waitForIdle();
  assert.equal(service.snapshot().tasks.find((row) => row.id === a).executions.at(-1).outcome, "succeeded");
});

test("a user-cancelled serial run does not block later queued work", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t, { retryPolicy: {} });
  const a = await add("A"), b = await add("B");
  start();
  await service.dispatch("task.move", { id: a, ifVersion: task(a).version, to: "in_progress" });
  await setPolicy(service, "serial");
  await until(() => task(a).executions[0]?.outcome === "running");
  await service.dispatch("execution.start", { id: b, ifVersion: task(b).version });
  await until(() => task(b).executions[0]?.outcome === "queued");
  runs[0].finish({ ok: false, error: "user cancelled" });
  await until(() => task(a).executions[0]?.outcome === "failed");
  await until(() => runs.length === 2);
  assert.equal(task(a).executions[0].errorCategory, "user_cancel");
  assert.equal(runs[1].taskId, b, "the queued task must continue after the earlier card is cancelled");
  assert.equal(task(b).executions[0].outcome, "running");
  runs[1].finish({ ok: true });
  await engine.waitForIdle();
});

test("progress parallel: global limit, same-directory writes serialize, isolated work fills free slots", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t, { maxConcurrent: 2 });
  const a = await add("A"), b = await add("B"), c = await add("C", { isolation: "worktree" }), d = await add("D", { isolation: "worktree" });
  await setPolicy(service, "parallel");
  start();
  for (const id of [a, b, c, d]) await engine.startTask(id);
  await until(() => task(c).executions[0]?.outcome === "running");
  assert.deepEqual(runs.map((run) => run.taskId), [a, c]);
  runs[0].finish({ ok: true });
  await until(() => task(b).executions[0]?.outcome === "running");
  assert.equal(engine.activeCount, 2);
  runs[1].finish({ ok: true });
  await until(() => task(d).executions[0]?.outcome === "running");
  runs[2].finish({ ok: true }); runs[3].finish({ ok: true });
  await engine.waitForIdle();
  assert.deepEqual(runs.map((run) => run.taskId), [a, c, b, d]);
});

test("progress recovery respects the old host lease, DSH restoration and a persistent three-resume cap", async (t) => {
  const { service, engine, start, runs, task, add, until } = await setup(t);
  const id = await add("Recovery", { checklist: ["remaining work"] });
  await setPolicy(service, "serial");
  let now = 10, restoring = true;
  engine.supervisor = new RunSupervisor({ service, engine, now: () => now,
    restoringSessions: async () => new Set(restoring ? ["lost"] : []) });
  await service.store.mutate("seed", (draft) => {
    const row = draft.tasks[0];
    row.status = "in_progress"; row.claimedBy = "lost";
    row.executions.push({ id: "old", outcome: "running", sessionId: "lost", lease: { ownerInstance: "old", expiresAt: 20 } });
  });
  start();
  await engine.reconcile();
  now = 30;
  await engine.reconcile();
  assert.equal(task(id).executions.length, 1);
  restoring = false;
  await engine.reconcile();
  for (let i = 1; i <= 3; i++) {
    await until(() => task(id).executions[i]?.outcome === "running");
    assert.equal(task(id).executions[i].recoveryCount, i);
    assert.equal(runs[i - 1].resumeSessionId, task(id).executions[i - 1].sessionId);
    assert.match(runs[i - 1].prompt, /remaining work/);
    await engine.reconcile();
    runs[i - 1].finish({ ok: false, error: "agent disposed" });
  }
  await until(() => task(id).waitingForHuman);
  await engine.waitForIdle();
  assert.equal(runs.length, 3);
  assert.match(task(id).waitingReason, /3 次/);
});

test("progress skips observed, restored, blocked, failed, claimed, dependent and human-held work", async (t) => {
  const { service, start, add, runs, task, engine, until } = await setup(t);
  const parent = await add("dependency");
  for (const patch of [{ origin: "session" }, { blocked: true }, { waitingForHuman: true }, { blockedBy: [parent] }, { workspaceId: "other" }, {}, {}, {}]) await add("skip", patch);
  await service.store.mutate("seed", (draft) => {
    for (const row of draft.tasks.slice(1)) row.status = "in_progress";
    draft.tasks[6].executions.push({ id: "stopped", outcome: "canceled" });
    draft.tasks[7].executions.push({ id: "failed", outcome: "failed" });
    draft.tasks[8].claimedBy = "someone";
  });
  await setPolicy(service, "serial");
  start();
  await setImmediate();
  assert.equal(runs.length, 0);
  assert.equal((await service.dispatch("progress.preview", { workspaceId: "ws" })).data.length, 0);
  await service.store.mutate("restore", (draft) => {
    pauseRestoredWork(draft);
    assert.equal(draft.settings.progressPolicies, undefined);
    delete draft.tasks[8].claimedBy;
  });
  await setPolicy(service, "serial");
  const fresh = await add("direct");
  await service.dispatch("task.move", { id: fresh, to: "in_progress", ifVersion: task(fresh).version });
  await until(() => task(fresh).executions[0]?.outcome === "running");
  assert.deepEqual(runs.map((run) => run.taskId), [fresh]);
  runs[0].finish({ ok: true });
  await engine.waitForIdle();
});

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
  const confirmed = (await service.dispatch("group.preview", { workspaceId: "ws", sortBy: "title" })).data;
  const { id } = (await service.dispatch("group.create", {
    title: "confirmed", workspaceId: "ws", policy: "serial", run: true, sortBy: "title", confirmed,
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
  assert.equal(task(a).status, "in_progress");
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

test("progress serial preview and queue follow the selected board lane sort order", async (t) => {
  const { service, engine, runs, task, add, until } = await setup(t);
  const blocker = await add("00 blocker"), a = await add("A task"), b = await add("B task");
  for (const id of [blocker, a, b]) {
    await service.dispatch("task.move", { id, ifVersion: task(id).version, to: "in_progress" });
  }
  await service.store.mutate("sort fixture", (draft) => {
    const row = (id) => draft.tasks.find((candidate) => candidate.id === id);
    Object.assign(row(blocker), { updatedAt: 100 });
    // Updated/priority sorting puts B before A; title sorting must put A before B.
    Object.assign(row(a), { updatedAt: 300, priority: "P2" });
    Object.assign(row(b), { updatedAt: 200, priority: "P0" });
  });
  const preview = (await service.dispatch("progress.preview", { workspaceId: "ws", sortBy: "title" })).data;
  assert.deepEqual(preview.map((row) => row.id), [blocker, a, b]);
  await service.dispatch("progress.update", { workspaceId: "ws", policy: "serial", confirmed: preview, sortBy: "title" });
  await engine.startTask(blocker, { progress: true });
  await until(() => task(blocker).executions[0]?.outcome === "running");
  // Enqueue in the opposite order to prove dispatch follows the lane order, not arrival order.
  await engine.startTask(b, { progress: true });
  await engine.startTask(a, { progress: true });
  assert.equal(runs.length, 1);
  runs[0].finish({ ok: true });
  await until(() => runs.length === 2);
  assert.equal(runs[1].taskId, a);
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, b);
  runs[2].finish({ ok: true });
  await engine.waitForIdle();
});

test("progress.sort reorders already queued serial work", async (t) => {
  const { service, engine, runs, task, add, until } = await setup(t);
  const blocker = await add("00 blocker"), zulu = await add("Zulu task"), alpha = await add("Alpha task");
  for (const id of [blocker, zulu, alpha]) {
    await service.dispatch("task.move", { id, ifVersion: task(id).version, to: "in_progress" });
  }
  await service.store.mutate("sort fixture", (draft) => {
    const row = (id) => draft.tasks.find((candidate) => candidate.id === id);
    Object.assign(row(blocker), { updatedAt: 100 });
    Object.assign(row(zulu), { updatedAt: 300 });
    Object.assign(row(alpha), { updatedAt: 200 });
  });
  const preview = (await service.dispatch("progress.preview", { workspaceId: "ws", sortBy: "updated" })).data;
  assert.deepEqual(preview.map((row) => row.id), [zulu, alpha, blocker]);
  await service.dispatch("progress.update", { workspaceId: "ws", policy: "serial", confirmed: preview, sortBy: "updated" });
  await engine.startTask(blocker, { progress: true });
  await until(() => task(blocker).executions[0]?.outcome === "running");
  await engine.startTask(zulu, { progress: true });
  await engine.startTask(alpha, { progress: true });
  await service.dispatch("progress.sort", { sortBy: "title" });
  runs[0].finish({ ok: true });
  await until(() => runs.length === 2);
  assert.equal(runs[1].taskId, alpha);
  runs[1].finish({ ok: true });
  await until(() => runs.length === 3);
  assert.equal(runs[2].taskId, zulu);
  runs[2].finish({ ok: true });
  await engine.waitForIdle();
});
