import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { DEFAULT_RETRY_POLICY } from "../lib/host/retry-policy.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, message = "condition not reached") {
  const limit = Date.now() + 4000;
  while (Date.now() < limit) { if (await predicate()) return; await tick(); }
  throw new Error(message);
}
function backend() {
  const requests = [], handles = [];
  let n = 0;
  return { requests, handles, async start(request) { requests.push(request); const deferred = Promise.withResolvers(); const h = { sessionId: `sess-${++n}`, completion: deferred.promise, resolve: (outcome) => deferred.resolve(outcome), cancel: async () => {} }; handles.push(h); return h; }, isAlive: () => false };
}
async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-engine-retry-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  return service;
}
const newTask = async (service, title = "retry task") => (await service.dispatch("task.create", { title, status: "todo" })).data;

test("engine failure with retryPolicy schedules 30s retry; timer fires retry and success lands in_review", async (t) => {
  const service = await setup(t); const task = await newTask(service);
  const bk = backend(); const timers = [];
  const engine = new ExecutionEngine({ service, backend: bk, retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000, scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; } });
  service.executionEngine = engine;
  await service.dispatch("execution.start", { id: task.id, ifVersion: task.version });
  await until(() => bk.requests.length === 1);
  bk.handles[0].resolve({ ok: false, error: "HTTP 429 rate limited" });
  await engine.waitForIdle();
  assert.equal(timers.length, 1); assert.equal(timers[0].delay, 30000);
  let current = (await service.getTask(task.id)).data;
  assert.equal(current.waitingForHuman, false);
  assert.equal(current.executions[0].nextRetryAt, 31000);
  assert.equal(current.executions[0].errorCategory, "transient");
  assert.equal(current.retryState.transientRetries, 1);
  assert.ok(current.history.some((entry) => entry.kind === "retry_scheduled"));
  timers.shift().fn();
  await until(() => bk.requests.length === 2);
  bk.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
  current = (await service.getTask(task.id)).data;
  assert.equal(current.status, "in_review");
  assert.equal(current.executions[1].outcome, "succeeded");
  assert.equal(current.executions[0].nextRetryAt, undefined, "consumed nextRetryAt is cleared");
});

test("three transient failures schedule three retries then waitingForHuman; no further timer", async (t) => {
  const service = await setup(t); const task = await newTask(service);
  const bk = backend(); const timers = [];
  const engine = new ExecutionEngine({ service, backend: bk, retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000, scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; } });
  service.executionEngine = engine;
  await service.dispatch("execution.start", { id: task.id, ifVersion: task.version });
  let timerCount = 0;
  for (let i = 0; i < 4; i += 1) {
    await until(() => bk.requests.length === i + 1);
    bk.handles[i].resolve({ ok: false, error: `HTTP 429 (attempt ${i + 1})` });
    await engine.waitForIdle();
    if (i < 3) { assert.equal(timers.length, 1); timers.shift().fn(); timerCount += 1; }
  }
  assert.equal(timerCount, 3, "three retry timers were scheduled");
  assert.equal(timers.length, 0, "last failure waitingForHuman schedules no further timer");
  current: {
    const current = (await service.getTask(task.id)).data;
    assert.equal(current.waitingForHuman, true);
    assert.match(current.waitingReason, /瞬态重试已用尽/);
    assert.equal(current.retryState.transientRetries, 3);
  }
});

test("context max-tokens schedules a resume continue round; pending nextRetryAt can be re-armed after restart", async (t) => {
  const service = await setup(t); const task = await newTask(service, "continue task");
  const bk = backend(); const timers = [];
  const engine = new ExecutionEngine({ service, backend: bk, retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000, scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; } });
  service.executionEngine = engine;
  await service.dispatch("execution.start", { id: task.id, ifVersion: task.version });
  await until(() => bk.requests.length === 1);
  bk.handles[0].resolve({ ok: false, error: "max-tokens stop" });
  await engine.waitForIdle();
  assert.equal(timers.length, 1); assert.equal(timers[0].delay, 0);
  let cur = (await service.getTask(task.id)).data;
  assert.equal(cur.executions[0].retryAction, "resume");
  assert.equal(cur.retryState.continuationRound, 1);
  timers.shift().fn();
  await until(() => bk.requests.length === 2);
  assert.equal(bk.requests[1].continuationRound, 1);
  // Simulate a host restart before the second timer can fire: persist a failed upcoming retry.
  bk.handles[1].resolve({ ok: false, error: "max-tokens stop" });
  await engine.waitForIdle();
  const persisted = (await service.getTask(task.id)).data;
  assert.equal(persisted.executions[1].nextRetryAt, 1000);
  const engine2 = new ExecutionEngine({ service, backend: bk, retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000, scheduleTimer: () => () => {} });
  assert.ok(engine2.schedulePendingRetries() >= 1);
  assert.equal(engine2.schedulePendingRetries(), 0, "already-armed execution is not scheduled twice");
});
