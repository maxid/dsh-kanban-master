import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine, buildExecutionPrompt } from "../lib/host/execution.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, message = "condition not reached") {
  const untilTime = Date.now() + 3000;
  while (Date.now() < untilTime) { if (await predicate()) return; await tick(); }
  throw new Error(message);
}

function fakeBackend() {
  const requests = [], handles = [];
  let n = 0;
  return { requests, handles, async start(request) {
    requests.push(request);
    const deferred = Promise.withResolvers();
    const handle = { sessionId: `sess-${++n}`, completion: deferred.promise, resolve: (outcome) => deferred.resolve(outcome), cancel: async () => {} };
    handles.push(handle); return handle;
  }, isAlive: () => false };
}

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-accept-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new LedgerStore({ filePath: path.join(home, "ledger.json") });
  const service = new TaskCenterService({ store, now: () => 10_000 });
  await service.init();
  return { service };
}

async function toReview(service, id) {
  await service.dispatch("task.move", { id, ifVersion: 1, to: "in_progress" });
  await service.dispatch("task.checklist", { id, ifVersion: 2, action: "add", items: ["one", "two"] });
  const moved = await service.dispatch("task.move", { id, ifVersion: 3, to: "in_review" });
  return moved.revision;
}

test("moving to done uses the acceptance guard and resumes rejected work even with a full checklist", async (t) => {
  const { service } = await setup(t);
  const { id } = (await service.dispatch("task.create", { title: "Review me", status: "todo" })).data;
  await toReview(service, id);
  await assert.rejects(service.dispatch("task.move", { id, ifVersion: 4, to: "done" }), { code: "unchecked-checklist" });
  await service.store.mutateTask(id, 4, "seed", (task) => {
    for (const item of task.checklist) item.checked = true;
    task.executions.push({ id: "first", outcome: "succeeded", sessionId: "s" });
  });
  await service.dispatch("task.reject", { id, ifVersion: 4, reason: "Fix broken login" });
  const requests = [];
  const engine = new ExecutionEngine({ service, backend: { async start(request) {
    requests.push(request);
    return { sessionId: "s", completion: Promise.resolve({ ok: true }) };
  } } });
  await engine.resume("first");
  await engine.waitForIdle();
  assert.match(requests[0].prompt, /Fix broken login/);
  const task = (await service.getTask(id)).data;
  assert.equal(task.status, "in_review");
  const accepted = (await service.dispatch("task.move", { id, ifVersion: task.version, to: "done" })).data;
  assert.equal(accepted.review.acceptedBy, "user");
  assert.equal(accepted.review.requiresHuman, false);
  await assert.rejects(engine.startTask(id), { code: "conflict" });
});

test("blocked, claimed or trashed cards cannot be executed; active jobs cannot be deleted or released", async (t) => {
  const { service } = await setup(t);
  const backend = fakeBackend();
  const engine = new ExecutionEngine({ service, backend });
  const make = async (title, extra) => (await service.dispatch("task.create", { title, status: "todo", ...extra })).data;
  const blocked = await make("blocked", { blocked: true });
  const held = await make("held");
  const trashed = await make("trash");
  await service.dispatch("task.claim", { id: held.id, workspaceId: held.workspaceId, ifVersion: 1, sessionId: "other" });
  await service.dispatch("task.delete", { id: trashed.id, ifVersion: 1 });
  for (const row of [blocked, held, trashed]) await assert.rejects(engine.startTask(row.id), { code: "conflict" });
  assert.equal(backend.requests.length, 0);
  const active = await make("active", { checklist: ["Check the build"], acceptanceCriteria: "no errors" });
  await engine.startTask(active.id);
  await until(async () => (await service.getTask(active.id)).data.status === "in_progress");
  assert.ok(backend.requests[0].prompt.includes(active.id));
  assert.match(backend.requests[0].prompt, /Check the build/);
  assert.match(backend.requests[0].prompt, /no errors/);
  const running = (await service.getTask(active.id)).data;
  for (const op of ["task.delete", "task.release", "task.move"]) {
    await assert.rejects(service.dispatch(op, { id: active.id, ifVersion: running.version, to: "todo" }), { code: "conflict" });
  }
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
});

test("accept is human-only, needs explicit unchecked confirmation, writes audit + report link, and reject feeds the next prompt", async (t) => {
  const { service } = await setup(t);
  const task = (await service.dispatch("task.create", { title: "Acceptance flow", status: "todo" })).data;
  await toReview(service, task.id);
  await service.store.mutateTask(task.id, 4, "seed-report", (current) => {
    current.executions.push({ id: "e-report", sessionId: "s-1", outcome: "succeeded", report: { summary: "done", changedFiles: ["a.ts"], checks: ["npm test"] } });
  });
  await assert.rejects(() => service.dispatch("task.accept", { id: task.id, ifVersion: 4 }, { actorKind: "agent" }), (error) => error.code === "human-only-done");
  await assert.rejects(() => service.dispatch("task.accept", { id: task.id, ifVersion: 4 }), (error) => error.code === "unchecked-checklist");
  assert.equal((await service.getTask(task.id)).data.status, "in_review");

  const rejected = await service.dispatch("task.reject", { id: task.id, ifVersion: 4, reason: "Fix failing tests" });
  assert.equal(rejected.data.status, "in_progress");
  assert.equal(rejected.data.review.lastRejectionReason, "Fix failing tests");
  assert.ok(rejected.data.history.some((entry) => entry.kind === "rejected" && entry.note === "Fix failing tests"));
  assert.match(buildExecutionPrompt(rejected.data), /上次验收退回原因：Fix failing tests/);

  const backend = fakeBackend();
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1, now: () => 10_000 });
  service.executionEngine = engine;
  const started = await service.dispatch("execution.start", { id: task.id, ifVersion: rejected.data.version });
  await until(() => backend.requests.length === 1);
  assert.match(backend.requests[0].prompt, /Fix failing tests/, "the next execution prompt includes the rejection reason");
  backend.handles[0].resolve({ ok: true });
  await engine.waitForIdle();
  const reviewed = (await service.getTask(task.id)).data;
  assert.equal(reviewed.status, "in_review");

  const accepted = await service.dispatch("task.accept", { id: task.id, ifVersion: reviewed.version, confirmUnchecked: true });
  assert.equal(accepted.data.status, "done");
  assert.equal(accepted.data.completionBasis, "user");
  assert.equal(accepted.data.review.reportExecutionId, "e-report");
  assert.equal(accepted.data.review.acceptedBy, "user");
  assert.ok(accepted.data.history.some((entry) => entry.kind === "accepted" && /e-report/.test(entry.note)));
  assert.equal(started.data.executionId !== undefined, true);
});

test("claim release, execution start/stop/retry commands work and stop is not reported as completion", async (t) => {
  const { service } = await setup(t);
  const task = (await service.dispatch("task.create", { title: "Execution controls", status: "todo" })).data;
  const claimed = await service.dispatch("task.claim", { id: task.id, ifVersion: 1, workspaceId: "inbox", sessionId: "s-ui" });
  assert.equal(claimed.data.claimedBy, "s-ui");
  const released = await service.dispatch("task.release", { id: task.id, ifVersion: claimed.data.version });
  assert.equal(released.data.status, "todo");
  assert.equal(released.data.claimedBy, undefined);

  const backend = fakeBackend();
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1, now: () => 10_000 });
  service.executionEngine = engine;
  const started = await service.dispatch("execution.start", { id: task.id, ifVersion: released.data.version });
  await until(() => backend.requests.length === 1);
  await until(async () => (await service.getTask(task.id)).data.status === "in_progress");
  const stopped = await service.dispatch("execution.stop", { executionId: started.data.executionId });
  assert.deepEqual(stopped.data, { stopped: true });
  let current = (await service.getTask(task.id)).data;
  assert.equal(current.status, "in_progress");
  assert.equal(current.claimedBy, undefined);
  assert.equal(current.executions.find((execution) => execution.id === started.data.executionId).outcome, "canceled");

  const retried = await service.dispatch("execution.retry", { executionId: started.data.executionId });
  await until(() => backend.requests.length === 2);
  await until(async () => (await service.getTask(task.id)).data.status === "in_progress");
  backend.handles[1].resolve({ ok: true });
  await engine.waitForIdle();
  current = (await service.getTask(task.id)).data;
  assert.equal(current.status, "in_review");
  assert.equal(current.executions.find((execution) => execution.id === retried.data.executionId).outcome, "succeeded");
});

test("execution commands return a clear 501 when no backend engine is attached", async (t) => {
  const { service } = await setup(t);
  const task = (await service.dispatch("task.create", { title: "No engine", status: "todo" })).data;
  await assert.rejects(() => service.dispatch("execution.start", { id: task.id }), (error) => error.status === 501 && error.code === "not-configured");
});
