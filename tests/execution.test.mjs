import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, message = "condition not reached") {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(message);
}

function fakeBackend(options = {}) {
  let counter = 0;
  const requests = [];
  const handles = [];
  return {
    requests, handles,
    async start(request) {
      requests.push(request);
      const deferred = Promise.withResolvers();
      const handle = {
        sessionId: request.resumeSessionId ?? `exec-session-${++counter}`, completion: deferred.promise,
        ...(options.goalId ? { goalId: options.goalId } : {}),
        canceled: false,
        cancel: async () => { handle.canceled = true; },
        resolve: (outcome) => deferred.resolve(outcome),
      };
      handles.push(handle);
      return handle;
    },
    isAlive: () => false,
  };
}

async function setup(t, backendOptions) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-execution-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => 5000 });
  await service.init();
  const backend = fakeBackend(backendOptions);
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1, now: () => 5000 });
  const create = async (title = "Exec task") => (await service.dispatch("task.create", {
    title, status: "todo", workspaceId: "ws-a", priority: "P1",
    model: { provider: "p", model: "m" }, presetId: "standard", permission: "workspace-write",
  })).data;
  return { service, backend, engine, create };
}

test("starting a backlog card promotes it atomically and never resumes the planning session", async (t) => {
  const { service, backend, engine } = await setup(t);
  service.executionEngine = engine;
  const { data: task } = await service.dispatch("task.create", {
    title: "Planned", status: "backlog", workspaceId: "ws-a", blocked: true,
  }, { actorKind: "agent", sessionId: "archived-source" });
  const start = (ifVersion) => service.dispatch("execution.start", { id: task.id, ifVersion, promoteBacklog: true });
  await assert.rejects(start(task.version), /阻塞/);
  assert.equal((await service.getTask(task.id)).data.status, "backlog");
  const { data: updated } = await service.dispatch("task.update", { id: task.id, ifVersion: task.version, patch: { blocked: false } });
  await assert.rejects(start(task.version), /version conflict/);
  assert.equal(backend.requests.length, 0);
  await start(updated.version);
  await until(() => service.snapshot().tasks[0].status === "in_progress");
  assert.equal(backend.requests.length, 1);
  assert.equal(backend.requests[0].resumeSessionId, undefined);
  const running = (await service.getTask(task.id)).data;
  assert.equal(running.createdBy.sessionId, "archived-source");
  assert.equal(running.claimedBy, "exec-session-1");
  await assert.rejects(start(running.version));
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  assert.equal((await service.getTask(task.id)).data.status, "in_review");
});

test("a successful run persists a complete execution record and enters in_review (not done)", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const task = await create();
  const started = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  assert.equal(backend.requests[0].task.id, task.id);
  const running = (await service.getTask(task.id)).data;
  assert.equal(running.status, "in_progress");
  assert.equal(running.claimedBy, "exec-session-1");
  const row = running.executions.find((execution) => execution.id === started.executionId);
  assert.equal(row.outcome, "running");
  assert.equal(row.sessionId, "exec-session-1");
  assert.equal(row.attempt, 1);
  assert.equal(row.model.provider, "p");
  assert.equal(row.presetId, "standard");
  assert.equal(row.permission, "workspace-write");
  assert.ok(typeof row.startedAt === "number");

  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  const done = (await service.getTask(task.id)).data;
  assert.equal(done.status, "in_review");
  assert.equal(done.claimedBy, undefined);
  const settled = done.executions.find((execution) => execution.id === started.executionId);
  assert.equal(settled.outcome, "succeeded");
  assert.ok(typeof settled.endedAt === "number");
  assert.notEqual(done.status, "done");
});

test("a failed run leaves the task in_progress + waitingForHuman, never completed", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const task = await create("Failing task");
  const started = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  backend.handles[0].resolve({ ok: false, error: "provider timeout" });
  await engine.waitForIdle();
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.status, "in_progress", "failure must never write in_review/done");
  assert.equal(after.waitingForHuman, true);
  assert.match(after.waitingReason, /provider timeout/);
  const row = after.executions.find((execution) => execution.id === started.executionId);
  assert.equal(row.outcome, "failed");
  assert.equal(row.errorMessage, "provider timeout");
});

test("the FIFO queue respects maxConcurrent=1 and starts the next task after settlement", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const a = await create("First"), b = await create("Second");
  const first = await engine.startTask(a.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  const second = await engine.startTask(b.id);
  await until(() => engine.queuedCount === 1);
  assert.equal(backend.requests.length, 1, "second run must wait for a slot");
  let rowB = (await service.getTask(b.id)).data.executions.find((execution) => execution.id === second.executionId);
  assert.equal(rowB.outcome, "queued");
  assert.equal((await service.getTask(b.id)).data.status, "todo", "a queued task is not claimed yet");

  backend.handles[0].resolve({ ok: true });
  await until(() => backend.requests.length === 2);
  assert.equal(backend.requests[1].task.id, b.id);
  await until(async () => (await service.getTask(b.id)).data.status === "in_progress");
  rowB = (await service.getTask(b.id)).data.executions.find((execution) => execution.id === second.executionId);
  assert.equal(rowB.outcome, "running");
  backend.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
  assert.equal((await service.getTask(a.id)).data.status, "in_review");
  assert.equal((await service.getTask(b.id)).data.status, "in_review");
  assert.equal(engine.activeCount, 0);
  assert.equal(service.snapshot().tasks.flatMap((task) => task.executions).filter((e) => e.outcome === "running").length, 0);
});

test("stop cancels a running or queued execution and does not auto-retry", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const a = await create("Stop running"), b = await create("Stop queued");
  const first = await engine.startTask(a.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  const second = await engine.startTask(b.id);
  await until(() => engine.queuedCount === 1);
  assert.equal(await engine.stop(second.executionId), true);
  let taskB = (await service.getTask(b.id)).data;
  assert.equal(taskB.executions.find((execution) => execution.id === second.executionId).outcome, "canceled");
  assert.equal(taskB.status, "todo");
  assert.equal(await engine.stop(first.executionId), true);
  assert.equal(backend.handles[0].canceled, true);
  const taskA = (await service.getTask(a.id)).data;
  assert.equal(taskA.executions.find((execution) => execution.id === first.executionId).outcome, "canceled");
  assert.equal(taskA.status, "in_progress", "stopping keeps the task in the in-progress lane");
  assert.equal(taskA.claimedBy, undefined);
  await engine.waitForIdle();
  // A late completion from the backend must not resurrect a canceled run.
  backend.handles[0].resolve({ ok: true });
  await tick(); await tick();
  assert.equal((await service.getTask(a.id)).data.status, "in_progress");
});

test("starting a stopped task again reuses its existing execution session and resumes the paused goal", async (t) => {
  const { service, backend, engine, create } = await setup(t, { goalId: "goal-live" });
  service.executionEngine = engine;
  const task = await create("Restart stopped task");
  const first = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  assert.equal(await engine.stop(first.executionId), true);
  const stopped = (await service.getTask(task.id)).data;
  const stoppedRow = stopped.executions.find((execution) => execution.id === first.executionId);
  assert.equal(stoppedRow.outcome, "canceled");
  assert.equal(stoppedRow.goalId, "goal-live", "stop records the live goal id for a later resume");

  const restarted = await service.dispatch("execution.start", { id: task.id, ifVersion: stopped.version });
  await until(() => backend.requests.length === 2);
  assert.equal(backend.requests[1].resumeSessionId, "exec-session-1", "manual start must not open a fresh session");
  assert.deepEqual(backend.requests[1].retry, { automatic: false, goalId: "goal-live" });
  const row = (await service.getTask(task.id)).data.executions.find((execution) => execution.id === restarted.data.executionId);
  assert.equal(row.retryFrom, first.executionId);
  assert.equal(row.sessionId, "exec-session-1");
  backend.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
  assert.equal((await service.getTask(task.id)).data.status, "in_review");
});

test("startup reconciliation interrupts orphaned runs, clears their claim, and resume reuses the session", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const task = await create("Recover me");
  const first = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  // Simulate a host restart: fresh engine + backend, same ledger.
  const backend2 = fakeBackend();
  const engine2 = new ExecutionEngine({ service, backend: backend2, maxConcurrent: 1, now: () => 5000 });
  const report = await engine2.reconcile();
  assert.equal(report.interrupted, 1);
  const interrupted = (await service.getTask(task.id)).data;
  const row = interrupted.executions.find((execution) => execution.id === first.executionId);
  assert.equal(row.outcome, "interrupted");
  assert.equal(interrupted.claimedBy, undefined);
  assert.equal(interrupted.waitingForHuman, true);
  assert.match(interrupted.waitingReason, /中断/);
  await engine2.waitForIdle();

  const resumed = await engine2.resume(first.executionId);
  await until(() => backend2.requests.length === 1);
  assert.equal(backend2.requests[0].resumeSessionId, "exec-session-1");
  assert.equal(backend2.requests[0].continuationRound, 1);
  backend2.handles[0].resolve({ ok: true });
  await engine2.waitForIdle();
  const finished = (await service.getTask(task.id)).data;
  assert.equal(finished.status, "in_review");
  assert.equal(finished.executions.find((execution) => execution.id === resumed.executionId).outcome, "succeeded");
});

test("retry only accepts failed/interrupted/canceled runs and failure returns a new attempt", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const task = await create();
  const first = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.outcome === "running")));
  backend.handles[0].resolve({ ok: false, error: "once" });
  await engine.waitForIdle();
  const retried = await engine.retry(first.executionId);
  await until(() => backend.requests.length === 2);
  assert.equal(backend.requests[1].task.id, task.id);
  backend.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.status, "in_review");
  assert.equal(after.executions.find((execution) => execution.id === retried.executionId).attempt, 2);
  await assert.rejects(() => engine.retry(retried.executionId), /only failed/);
});

test("a task subagent is delegated through DSH, recorded on the execution, and kept on continuation", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const task = await create("Delegate with codex");
  const selected = (await service.dispatch("task.update", {
    id: task.id, ifVersion: task.version, patch: { subagent: "codex" },
  })).data;
  const first = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  assert.equal(backend.requests[0].task.subagent, "codex");
  assert.match(backend.requests[0].prompt, /subagent_codex/);
  assert.match(backend.requests[0].prompt, /Codex/);
  assert.match(backend.requests[0].prompt, /自包含/);
  const running = (await service.getTask(task.id)).data;
  assert.equal(running.executions.find((execution) => execution.id === first.executionId).subagent, "codex");
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.id === first.executionId && execution.outcome === "running")));
  backend.handles[0].resolve({ ok: false, error: "once" });
  await engine.waitForIdle();
  const resumed = await engine.resume(first.executionId);
  await until(() => backend.requests.length === 2);
  assert.equal(backend.requests[1].resumeSessionId, "exec-session-1");
  assert.match(backend.requests[1].prompt, /续跑交接包/);
  assert.match(backend.requests[1].prompt, /subagent_codex/);
  const resumedRow = (await service.getTask(task.id)).data.executions.find((execution) => execution.id === resumed.executionId);
  assert.equal(resumedRow.subagent, "codex");
  backend.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
});

test("changing the subagent on retry opens a fresh session with the new delegation prompt", async (t) => {
  const { service, backend, engine, create } = await setup(t);
  const task = await create("Switch subagent");
  let current = (await service.dispatch("task.update", {
    id: task.id, ifVersion: task.version, patch: { subagent: "claude-code" },
  })).data;
  const first = await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  assert.match(backend.requests[0].prompt, /subagent_claude_code/);
  await until(() => service.snapshot().tasks.some((candidate) => candidate.executions.some((execution) => execution.id === first.executionId && execution.outcome === "running")));
  backend.handles[0].resolve({ ok: false, error: "once" });
  await engine.waitForIdle();
  current = (await service.getTask(task.id)).data;
  await service.dispatch("task.update", {
    id: task.id, ifVersion: current.version, patch: { subagent: "codex" },
  });
  const retried = await engine.retry(first.executionId);
  await until(() => backend.requests.length === 2);
  assert.equal(backend.requests[1].resumeSessionId, undefined, "a different subagent cannot reuse the old delegation goal");
  assert.equal(backend.requests[1].retry, undefined);
  assert.match(backend.requests[1].prompt, /subagent_codex/);
  assert.doesNotMatch(backend.requests[1].prompt, /subagent_claude_code/);
  const row = (await service.getTask(task.id)).data.executions.find((execution) => execution.id === retried.executionId);
  assert.equal(row.subagent, "codex");
  assert.equal(row.resumeSessionId, undefined);
  assert.equal(row.retryFrom, first.executionId);
  backend.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
});
