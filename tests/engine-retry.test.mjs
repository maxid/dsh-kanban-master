import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { createDshExecutionBackend } from "../lib/host/dsh-execution-backend.js";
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

test("ECONNRESET retries rearm one DSH goal across restart, desktop restore and manual retry", async (t) => {
  const service = await setup(t);
  const task = await newTask(service);
  const timers = [], events = [], refs = [];
  let goal, created = 0, restored = 0, opened = false;
  const agent = {
    id: "execution-session", status: "idle",
    session: { get seq() { return events.length; }, readEvents: async (from) => events.slice(from) },
    followup() { assert.fail("the Goal driver alone dispatches each round"); },
    async whenIdle() {
      if (goal?.activation !== "armed") return;
      const done = ++goal.roundsStarted === 4;
      goal.activation = "disarmed";
      if (done) goal.phase = "complete";
      const reason = done ? { kind: "completed" } : { kind: "error", error: { code: "NETWORK", message: "ECONNRESET: Client network socket disconnected before secure TLS connection was established" } };
      events.push({ type: "turn/end", data: { reason } });
    },
  };
  const backend = createDshExecutionBackend({
    agents: {
      get: () => opened ? agent : undefined,
      async create() { created++; return { agent }; },
      async resume() { restored++; return { agent }; },
    },
    getService: (key) => key === "agentDefaultModel" ? { currentSelection: () => ({ provider: "host", model: "test" }) } : undefined,
    goals: {
      get: () => goal && { ...goal },
      clear() { assert.fail("do not clear the pending goal"); },
      create(_, request) {
        assert.equal(goal, undefined);
        goal = { ...request, id: "goal-original", revision: 1, phase: "active", activation: "armed", roundsStarted: 0 };
        return { ...goal };
      },
      resume(owner, ref) {
        assert.equal(owner, agent);
        refs.push(ref);
        goal = { ...goal, revision: goal.revision + 1, activation: "armed" };
        return { ...goal };
      },
    },
  });
  const makeEngine = () => new ExecutionEngine({ service, backend, retryPolicy: DEFAULT_RETRY_POLICY,
    scheduleTimer: (fn) => { timers.push(fn); return () => {}; } });
  const latest = () => service.snapshot().tasks[0].executions.at(-1);
  service.executionEngine = makeEngine();
  await service.dispatch("execution.start", { id: task.id });
  await service.executionEngine.waitForIdle();
  assert.equal(latest().errorCategory, "transient");
  service.executionEngine.dispose();
  timers.length = 0;
  const engine = service.executionEngine = makeEngine();
  assert.equal(engine.schedulePendingRetries(), 1);
  timers.shift()();
  await until(() => service.snapshot().tasks[0].executions.length === 2);
  await engine.waitForIdle();
  assert.equal(latest().errorCategory, "transient");
  opened = true;
  await service.dispatch("execution.retry", { executionId: latest().id });
  await engine.waitForIdle();
  await service.dispatch("task.retry_continue", { id: task.id, ifVersion: service.snapshot().tasks[0].version });
  await engine.waitForIdle();
  assert.equal(created, 1);
  assert.equal(restored, 1);
  assert.deepEqual(refs, [1, 2, 3].map((revision) => ({ id: "goal-original", revision })));
  assert.ok(service.snapshot().tasks[0].executions.every((run) => run.goalId === goal.id && run.sessionId === agent.id));
  assert.equal(service.snapshot().tasks[0].status, "in_review");
});

test("automatic retry after restart, manual retry and budget reset share one execution session", async (t) => {
  const service = await setup(t);
  const task = await newTask(service);
  await service.store.mutate("seed", (draft) => {
    const row = draft.tasks[0];
    row.primarySessionId = "planning-only";
    row.model = { provider: "fixture", model: "test" };
    row.prompt = "核实最终结果";
    row.checklist = [{ id: "item", text: "已完成", checked: true }];
  });
  const created = [], resumed = [], messages = [], timers = [];
  const events = [];
  const agent = {
    id: "execution-session", status: "idle",
    session: { get seq() { return events.length; }, readEvents: async (from) => events.slice(from) },
    followup(message) {
      messages.push(message.content[0].text);
      const reason = messages.length < 4 ? { kind: "error", error: { message: "HTTP 429" } } : { kind: "completed" };
      events.push({ type: "turn/end", data: { reason } });
    },
    whenIdle: async () => {},
  };
  const backend = createDshExecutionBackend({ agents: {
    get: () => undefined,
    async create({ sessionId }) { created.push(sessionId); return { agent }; },
    async resume({ resumeSessionId }) { resumed.push(resumeSessionId); return { agent }; },
  } });
  const makeEngine = () => new ExecutionEngine({ service, backend, retryPolicy: DEFAULT_RETRY_POLICY,
    scheduleTimer: (fn) => { timers.push(fn); return () => {}; } });
  service.executionEngine = makeEngine();
  await service.dispatch("execution.start", { id: task.id });
  await service.executionEngine.waitForIdle();
  service.executionEngine.dispose();
  timers.length = 0;
  const engine = service.executionEngine = makeEngine();
  assert.equal(engine.schedulePendingRetries(), 1);
  timers.shift()();
  await until(() => messages.length === 2);
  await engine.waitForIdle();
  const latest = () => service.snapshot().tasks[0].executions.at(-1);
  assert.equal(latest().resumeSessionId, agent.id);
  await service.dispatch("execution.retry", { executionId: latest().id });
  await engine.waitForIdle();
  await service.dispatch("task.retry_continue", { id: task.id, ifVersion: service.snapshot().tasks[0].version });
  await engine.waitForIdle();
  assert.equal(created.length, 1);
  assert.deepEqual(resumed, [agent.id, agent.id, agent.id]);
  assert.equal(messages.length, 4, "a retry is not a no-work continuation even with all checklist items checked");
  for (const text of messages) assert.match(text, /核实最终结果/);
  const runs = service.snapshot().tasks[0].executions;
  assert.equal(new Set(runs.map((run) => run.id)).size, 4);
  assert.ok(runs.every((run) => run.sessionId === agent.id && run.continuationRound === 0));
  assert.equal(latest().outcome, "succeeded");
});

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

test("recoverRetryableFailures re-plans an old unknown transient failure and retries it immediately", async (t) => {
  const service = await setup(t);
  const task = await newTask(service, "old ambiguous failure");
  await service.store.mutate("seed old failure", (draft) => {
    const row = draft.tasks[0];
    row.status = "in_progress";
    row.waitingForHuman = false;
    row.retryState = { transientRetries: 0, continuationRound: 0, noProgressStreak: 0 };
    row.executions = [{
      id: "e-old", outcome: "failed", attempt: 1, progress: true,
      errorMessage: "AMBIGUOUS_DELIVERY: dsh-opencode-go/deepseek-v4.1-flash: WebSocket delivery uncertain.",
      errorCategory: "unknown", endedAt: 900,
    }];
    draft.settings = { ...(draft.settings ?? {}), progressPolicies: { inbox: "serial" } };
  });
  const bk = backend(), timers = [];
  const engine = new ExecutionEngine({
    service, backend: bk, retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000,
    scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  service.executionEngine = engine;

  assert.equal(await engine.recoverRetryableFailures(), 1);
  const row = service.snapshot().tasks[0];
  const last = row.executions[0];
  assert.equal(row.waitingForHuman, false);
  assert.equal(last.errorCategory, "transient");
  assert.equal(last.retryAction, "retry");
  assert.equal(last.nextRetryAt, 1000);
  assert.equal(row.retryState.transientRetries, 1);
  assert.ok(row.history.some((entry) => entry.kind === "retry_scheduled"));
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 0);
  assert.equal(await engine.recoverRetryableFailures(), 0, "a scheduled retry is not recovered twice");

  timers.shift().fn();
  await until(() => bk.requests.length === 1);
  assert.equal(bk.requests[0].task.id, task.id);
  bk.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  assert.equal(service.snapshot().tasks[0].status, "in_review");
  assert.equal(service.snapshot().tasks[0].executions.at(-1).outcome, "succeeded");
});

test("recoverRetryableFailures reclassifies old DNS holds as network waits and retries without human escalation", async (t) => {
  const service = await setup(t);
  const task = await newTask(service, "old DNS failure");
  const dns = "NETWORK: dsh-opencode-go/deepseek-v4.1-flash: getaddrinfo ENOTFOUND opencode.ai";
  await service.store.mutate("seed old DNS hold", (draft) => {
    const row = draft.tasks[0];
    row.status = "in_progress";
    row.waitingForHuman = true;
    row.waitingReason = "无法自动分类的错误";
    row.retryState = { transientRetries: 0, continuationRound: 0, noProgressStreak: 0 };
    row.executions = [{
      id: "e-old-dns", outcome: "failed", attempt: 1, progress: true,
      errorMessage: dns, errorCategory: "unknown", endedAt: 900,
    }];
    row.history = [{ kind: "retry_exhausted", by: "system", at: 901, note: "unknown: old classifier" }];
    draft.settings = { ...(draft.settings ?? {}), progressPolicies: { inbox: "serial" } };
  });
  const bk = backend(), timers = [];
  const engine = new ExecutionEngine({
    service, backend: bk, retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000,
    scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  service.executionEngine = engine;

  assert.equal(await engine.recoverRetryableFailures(), 1);
  const row = service.snapshot().tasks[0];
  const last = row.executions[0];
  assert.equal(row.waitingForHuman, false);
  assert.equal(last.errorCategory, "network");
  assert.equal(last.retryAction, "retry");
  assert.equal(last.nextRetryAt, 1000);
  assert.equal(row.retryState.networkRetries, 1);
  assert.equal(row.retryState.transientRetries, 0);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 0);
  assert.equal(await engine.recoverRetryableFailures(), 0, "a scheduled network retry is not recovered twice");

  timers.shift().fn();
  await until(() => bk.requests.length === 1);
  assert.equal(bk.requests[0].task.id, task.id);
  bk.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  assert.equal(service.snapshot().tasks[0].status, "in_review");
});

test("recoverRetryableFailures leaves explicit stops and non-retryable holds alone, but recovers old system holds and session cancellations", async (t) => {
  const service = await setup(t);
  const stopped = await newTask(service, "explicitly stopped");
  const sessionCanceled = await newTask(service, "session cancelled");
  const held = await newTask(service, "config hold");
  const oldHold = await newTask(service, "old system hold");
  await service.store.mutate("seed recover cases", (draft) => {
    const row = (id) => draft.tasks.find((candidate) => candidate.id === id);
    Object.assign(row(stopped.id), {
      status: "in_progress", waitingForHuman: false,
      executions: [{ id: "e-stop", outcome: "canceled", attempt: 1, progress: true, errorMessage: "user cancelled", errorCategory: "user_cancel", endedAt: 800 }],
    });
    Object.assign(row(sessionCanceled.id), {
      status: "in_progress", waitingForHuman: false,
      retryState: { transientRetries: 0, continuationRound: 0, noProgressStreak: 0 },
      executions: [{ id: "e-session-stop", outcome: "failed", attempt: 1, progress: true, errorMessage: "user cancelled", errorCategory: "user_cancel", endedAt: 820 }],
    });
    Object.assign(row(held.id), {
      status: "in_progress", waitingForHuman: true, waitingReason: "permission denied 403",
      executions: [{ id: "e-held", outcome: "failed", attempt: 1, progress: true, errorMessage: "permission denied 403", errorCategory: "config_permission", endedAt: 850 }],
    });
    Object.assign(row(oldHold.id), {
      status: "in_progress", waitingForHuman: true, waitingReason: "无法自动分类的错误",
      retryState: { transientRetries: 0, continuationRound: 0, noProgressStreak: 0 },
      executions: [{
        id: "e-old-hold", outcome: "failed", attempt: 1, progress: true,
        errorMessage: "goal disarmed before completion", errorCategory: "unknown", endedAt: 900,
      }],
      history: [{ kind: "retry_exhausted", by: "system", at: 901, note: "unknown: old classifier" }],
    });
    draft.settings = { ...(draft.settings ?? {}), progressPolicies: { inbox: "serial" } };
  });
  const timers = [];
  const engine = new ExecutionEngine({
    service, backend: backend(), retryPolicy: DEFAULT_RETRY_POLICY, now: () => 1000,
    scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  service.executionEngine = engine;

  assert.equal(await engine.recoverRetryableFailures(), 2);
  const snapshot = service.snapshot();
  const afterStopped = snapshot.tasks.find((row) => row.id === stopped.id);
  assert.equal(afterStopped.executions[0].outcome, "canceled");
  assert.equal(afterStopped.waitingForHuman, false);
  const afterSessionCanceled = snapshot.tasks.find((row) => row.id === sessionCanceled.id);
  assert.equal(afterSessionCanceled.executions[0].retryAction, "retry");
  assert.equal(afterSessionCanceled.executions[0].errorCategory, "user_cancel");
  assert.equal(afterSessionCanceled.retryState.transientRetries, 1);
  const afterHeld = snapshot.tasks.find((row) => row.id === held.id);
  assert.equal(afterHeld.waitingForHuman, true);
  assert.equal(afterHeld.executions[0].errorCategory, "config_permission");
  const afterOldHold = snapshot.tasks.find((row) => row.id === oldHold.id);
  assert.equal(afterOldHold.waitingForHuman, false);
  assert.equal(afterOldHold.executions[0].errorCategory, "transient");
  assert.equal(afterOldHold.executions[0].retryAction, "retry");
  assert.equal(afterOldHold.retryState.transientRetries, 1);
  assert.equal(timers.length, 2);
  assert.ok(timers.every((timer) => timer.delay === 0));
  engine.dispose();
});
