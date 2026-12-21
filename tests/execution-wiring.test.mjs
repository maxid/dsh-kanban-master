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

function fakeBackend() {
  let counter = 0;
  const requests = [];
  const handles = [];
  return {
    requests, handles,
    async start(request) {
      requests.push(request);
      const deferred = Promise.withResolvers();
      const handle = {
        sessionId: `exec-session-${++counter}`, completion: deferred.promise,
        cancel: async () => {},
        resolve: (outcome) => deferred.resolve(outcome),
      };
      handles.push(handle);
      return handle;
    },
    isAlive: () => false,
  };
}

async function setup(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-exec-wiring-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => 5000 });
  await service.init();
  const backend = fakeBackend();
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: options.maxConcurrent ?? 1, now: () => 5000 });
  service.executionEngine = engine;
  return { service, backend, engine };
}

test("execution resolves the model from unified settings when the task has none", async (t) => {
  const { service, backend, engine } = await setup(t);
  await service.dispatch("settings.update", { patch: { model: "prov-b/model-b" } });
  const task = (await service.dispatch("task.create", { title: "Settings model", status: "todo", workspaceId: "ws-a" })).data;
  assert.equal(task.model, undefined);
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  assert.deepEqual(backend.requests[0].task.model, { provider: "prov-b", model: "model-b" });
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
});

test("a task-pinned model wins over the settings model", async (t) => {
  const { service, backend, engine } = await setup(t);
  await service.dispatch("settings.update", { patch: { model: "prov-b/model-b" } });
  const task = (await service.dispatch("task.create", {
    title: "Pinned model", status: "todo", workspaceId: "ws-a",
    model: { provider: "prov-a", model: "model-a", reasoningEffort: "high" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  assert.deepEqual(backend.requests[0].task.model, { provider: "prov-a", model: "model-a", reasoningEffort: "high" });
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
});

test("task.create applies defaultPermission and defaultIsolation from unified settings", async (t) => {
  const { service } = await setup(t);
  await service.dispatch("settings.update", { patch: { defaultPermission: "read-only", defaultIsolation: "worktree" } });
  const task = (await service.dispatch("task.create", { title: "Defaults", status: "todo", workspaceId: "ws-a" })).data;
  assert.equal(task.permission, "read-only");
  assert.equal(task.isolation, "worktree");
  const explicit = (await service.dispatch("task.create", {
    title: "Explicit", status: "todo", workspaceId: "ws-a", permission: "danger-full-access", isolation: "none",
  })).data;
  assert.equal(explicit.permission, "danger-full-access");
  assert.equal(explicit.isolation, "none");
});

test("execution concurrency follows unified settings.maxConcurrent when configured", async (t) => {
  const { service, backend, engine } = await setup(t, { maxConcurrent: 3 });
  await service.dispatch("settings.update", { patch: { maxConcurrent: 2 } });
  const ids = [];
  for (const title of ["One", "Two", "Three"]) {
    const task = (await service.dispatch("task.create", { title, status: "todo", workspaceId: "ws-a" })).data;
    ids.push(task.id);
    await engine.startTask(task.id);
  }
  await until(() => backend.requests.length === 2);
  assert.equal(engine.activeCount, 2);
  assert.equal(backend.requests.length, 2);
  backend.handles[0].resolve({ ok: true });
  await until(() => backend.requests.length === 3);
  assert.equal(engine.activeCount, 2);
  backend.handles[1].resolve({ ok: true });
  backend.handles[2].resolve({ ok: true });
  await engine.waitForIdle();
});

test("execution.start refuses a task whose blockedBy prerequisite is not satisfied", async (t) => {
  const { service, backend } = await setup(t);
  const blocker = (await service.dispatch("task.create", { title: "Blocker", status: "todo", workspaceId: "ws-a" })).data;
  const dependent = (await service.dispatch("task.create", {
    title: "Dependent", status: "todo", workspaceId: "ws-a", blockedBy: [blocker.id],
  })).data;
  await assert.rejects(
    () => service.dispatch("execution.start", { id: dependent.id, ifVersion: dependent.version }),
    (error) => {
      assert.equal(error.code, "dependency_blocked");
      assert.match(String(error.message), /dependency_blocked/);
      return true;
    },
  );
  assert.equal(backend.requests.length, 0);
  const unchanged = (await service.getTask(dependent.id)).data;
  assert.equal(unchanged.executions.length, 0);

  let current = (await service.dispatch("task.move", { id: blocker.id, ifVersion: blocker.version, to: "in_progress" })).data;
  current = (await service.dispatch("task.move", { id: blocker.id, ifVersion: current.version, to: "in_review" })).data;
  assert.equal(current.status, "in_review");
  const started = await service.dispatch("execution.start", { id: dependent.id, ifVersion: dependent.version });
  assert.equal(started.data.state, "queued");
});

test("waitingForHuman alone does not block a manual execution start", async (t) => {
  const { service, backend, engine } = await setup(t);
  const task = (await service.dispatch("task.create", {
    title: "Waiting", status: "todo", workspaceId: "ws-a", waitingForHuman: true, waitingReason: "needs answer",
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
});

test("a successful scheduled run applies periodicCompletion rearm inside settlement", async (t) => {
  const { service, backend, engine } = await setup(t);
  const task = (await service.dispatch("task.create", {
    title: "Periodic rearm", status: "todo", workspaceId: "ws-a",
    execution: { mode: "scheduled", cron: "*/5 * * * *", periodicCompletion: "rearm" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.status, "todo");
  assert.equal(after.executions[0].outcome, "succeeded");
  assert.equal(typeof after.execution.nextRunAt, "number");
  assert.equal(after.execution.periodicCompletion, "rearm");
});

test("a successful scheduled run with spawn policy creates a successor todo carrying the cron", async (t) => {
  const { service, backend, engine } = await setup(t);
  const task = (await service.dispatch("task.create", {
    title: "Periodic spawn", status: "todo", workspaceId: "ws-a",
    execution: { mode: "scheduled", cron: "*/5 * * * *" },
  })).data;
  await engine.startTask(task.id);
  await until(() => backend.requests.length === 1);
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  const snapshot = service.snapshot();
  const original = snapshot.tasks.find((row) => row.id === task.id);
  assert.equal(original.status, "in_review");
  const successor = snapshot.tasks.find((row) => row.id !== task.id);
  assert.ok(successor, "a successor task must be created");
  assert.equal(successor.status, "todo");
  assert.equal(successor.execution.mode, "scheduled");
  assert.equal(successor.execution.cron, "*/5 * * * *");
});
