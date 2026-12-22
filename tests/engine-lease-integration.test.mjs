import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { RunSupervisor } from "../lib/host/run-supervisor.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, message = "condition not reached") { const limit = Date.now() + 4000; while (Date.now() < limit) { if (await predicate()) return; await tick(); } throw new Error(message); }
function backend() {
  const requests = [], handles = []; let n = 0;
  return { requests, handles, async start(request) { requests.push(request); const d = Promise.withResolvers(); const h = { sessionId: `sess-${++n}`, completion: d.promise, resolve: (outcome) => d.resolve(outcome), cancel: async () => {} }; handles.push(h); return h; }, isAlive: (id) => handles.some((h) => h.sessionId === id) };
}

async function setup(t, leaseMs = 6000) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-engine-lease-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const bk = backend();
  const clock = { now: 1000 };
  const engine = new ExecutionEngine({ service, backend: bk, maxConcurrent: 1, now: () => clock.now });
  const supervisor = new RunSupervisor({ service, engine, backend: bk, ownerInstance: "host-test", leaseMs, now: () => clock.now });
  engine.supervisor = supervisor; service.executionEngine = engine;
  const task = (await service.dispatch("task.create", { title: "lease integration", status: "todo" })).data;
  return { service, bk, engine, supervisor, task, clock };
}

test("engine dispatch acquires a supervisor lease, exposes ownerInstance, and releases it after success", async (t) => {
  const { service, bk, engine, task } = await setup(t);
  await service.dispatch("execution.start", { id: task.id, ifVersion: task.version });
  await until(() => bk.requests.length === 1);
  await until(async () => (await service.getTask(task.id)).data.executions[0].outcome === "running");
  let cur = (await service.getTask(task.id)).data;
  assert.equal(cur.executions[0].lease.ownerInstance, "host-test");
  assert.equal(cur.executions[0].lease.expiresAt, 7000);
  assert.equal(cur.executions[0].outcome, "running");
  bk.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  cur = (await service.getTask(task.id)).data;
  assert.equal(cur.status, "in_review");
  assert.equal(cur.executions[0].outcome, "succeeded");
  assert.equal(cur.executions[0].lease, undefined, "lease released after settle");
});

test("engine heartbeat renews the lease expiresAt while the run is active", async (t) => {
  const { service, bk, engine, task, clock } = await setup(t, 300);
  await service.dispatch("execution.start", { id: task.id, ifVersion: task.version });
  await until(() => bk.requests.length === 1);
  await until(async () => (await service.getTask(task.id)).data.executions[0].outcome === "running");
  let ex = (await service.getTask(task.id)).data.executions[0];
  assert.equal(ex.lease.expiresAt, 1300);
  clock.now = 5000;
  await new Promise((resolve) => setTimeout(resolve, 1150));
  ex = (await service.getTask(task.id)).data.executions[0];
  assert.equal(ex.lease.heartbeatAt, 5000);
  assert.equal(ex.lease.expiresAt, 5300);
  bk.handles[0].resolve({ ok: true }); await engine.waitForIdle();
});

test("engine.stop clears a held lease when canceling a running execution", async (t) => {
  const { service, bk, engine, task } = await setup(t);
  const started = await service.dispatch("execution.start", { id: task.id, ifVersion: task.version });
  await until(() => bk.requests.length === 1);
  await service.dispatch("execution.stop", { executionId: started.data.executionId });
  const cur = (await service.getTask(task.id)).data;
  assert.equal(cur.status, "in_progress");
  assert.equal(cur.claimedBy, undefined);
  assert.equal(cur.executions[0].outcome, "canceled");
  assert.equal(cur.executions[0].lease, undefined);
});

test("host entry wiring attaches a RunSupervisor to the real Engine", async (t) => {
  const previous = process.env.DSH_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-entry-lease-"));
  process.env.DSH_HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });
  const mod = await import("../lib/index.js");
  let service;
  const fakeAgents = { async create() { throw new Error("not used"); }, async resume() { throw new Error("not used"); }, get() { return undefined; } };
  mod.apply({ logger: { info() {}, warn() {} }, provide: (_n, v) => { service = v; }, effect: () => {}, inject: (deps, callback) => { if (deps[0] === "agents") callback({ agents: fakeAgents, effect: (inner) => { inner(); } }); } });
  await service.ready();
  assert.ok(service.executionEngine.supervisor instanceof RunSupervisor);
});

test("a live foreign lease prevents this engine from dispatching the queued record twice", async (t) => {
  const { service, bk, engine, task, clock } = await setup(t);
  await service.store.mutate("seed locked queued", (draft) => {
    const row = draft.tasks.find((candidate) => candidate.id === task.id);
    row.executions.push({ id: "e-lock", outcome: "queued", attempt: 1, continuationRound: 0, queuedAt: 0, createdAt: 0,
      lease: { id: "lease-other", ownerInstance: "other-host", acquiredAt: 999, heartbeatAt: 999, expiresAt: 9999, generation: 1 } });
  });
  await engine.reconcile();
  const ex = (await service.getTask(task.id)).data.executions.find((e) => e.id === "e-lock");
  assert.equal(bk.requests.length, 0, "no backend start while another host owns a live lease");
  assert.equal(ex.outcome, "queued", "a second host cannot fail another host's work");
  clock.now = 10000;
  await engine.reconcile();
  await engine.reconcile();
  await until(() => bk.requests.length === 1);
  bk.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  assert.equal(bk.requests.length, 1);
});

test("engine.reconcile does not interrupt a running execution whose foreign lease is still live", async (t) => {
  const { service, engine, task } = await setup(t);
  await service.store.mutate("seed foreign running", (draft) => {
    const row = draft.tasks.find((candidate) => candidate.id === task.id);
    row.status = "in_progress";
    row.executions.push({ id: "e-foreign", outcome: "running", attempt: 1, continuationRound: 0, sessionId: "sess-foreign", startedAt: 999,
      lease: { id: "lease-foreign", ownerInstance: "other-host", acquiredAt: 900, heartbeatAt: 900, expiresAt: 99999, generation: 1 } });
  });
  await engine.reconcile();
  const ex = (await service.getTask(task.id)).data.executions.find((e) => e.id === "e-foreign");
  assert.equal(ex.outcome, "running");
  assert.equal(ex.lease.ownerInstance, "other-host");
});
