import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate, message = "condition not reached") { const limit = Date.now() + 4000; while (Date.now() < limit) { if (await predicate()) return; await tick(); } throw new Error(message); }
function backend() {
  const requests = [], handles = []; let n = 0;
  return { requests, handles, async start(request) { requests.push(request); const d = Promise.withResolvers(); handles.push({ sessionId: `sess-${++n}`, completion: d.promise, resolve: (outcome) => d.resolve(outcome), cancel: async () => {} }); return handles[handles.length - 1]; }, isAlive: () => false };
}
async function setup(t, taskFields) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-handoff-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const task = (await service.dispatch("task.create", { title: "handoff task", status: "todo" })).data;
  await service.store.mutate("seed previous", (draft) => {
    const row = draft.tasks.find((candidate) => candidate.id === task.id);
    row.status = "in_progress"; row.checklist = taskFields.checklist ?? []; row.nextSteps = taskFields.nextSteps ?? [];
    row.executions = [{ id: "e-prev", outcome: "failed", attempt: 1, continuationRound: 0, sessionId: "sess-prev", errorMessage: "stream interrupted" }];
  });
  const bk = backend(); const engine = new ExecutionEngine({ service, backend: bk, maxConcurrent: 1 });
  service.executionEngine = engine;
  return { service, bk, engine, taskId: task.id };
}

test("engine.resume builds a deterministic handoff prompt with runId/attempt and persists execution.checkpoint", async (t) => {
  const { service, bk, engine, taskId } = await setup(t, { checklist: [{ id: "c1", text: "Done item", checked: true }, { id: "c2", text: "Pending item", checked: false }], nextSteps: ["finish pending item"] });
  const resumed = await engine.resume("e-prev");
  assert.equal(resumed.state, "queued");
  await until(() => bk.requests.length === 1);
  const request = bk.requests[0];
  assert.equal(request.continuationRound, 1);
  assert.equal(request.resumeSessionId, "sess-prev");
  assert.match(request.prompt, /续跑 runId=/);
  assert.match(request.prompt, new RegExp(`runId: ${resumed.executionId}`));
  assert.match(request.prompt, /attempt: 2/);
  assert.match(request.prompt, /Pending item/);
  assert.match(request.prompt, /Done item/);
  assert.match(request.prompt, /不要重做/);
  const current = (await service.getTask(taskId)).data;
  const next = current.executions.find((e) => e.id === resumed.executionId);
  assert.equal(next.checkpoint.version, 1);
  assert.deepEqual(next.checkpoint.pendingChecklist.map((item) => item.text), ["Pending item"]);
  bk.handles[0].resolve({ ok: true }); await engine.waitForIdle();
  assert.equal((await service.getTask(taskId)).data.status, "in_review");
});

test("a continuation with no remaining work skips backend entirely and moves to in_review", async (t) => {
  const { service, bk, engine, taskId } = await setup(t, { checklist: [{ id: "c1", text: "All done", checked: true }], nextSteps: [] });
  const resumed = await engine.resume("e-prev");
  await until(async () => (await service.getTask(taskId)).data.executions.some((e) => e.id === resumed.executionId), "new execution missing");
  await until(async () => (await service.getTask(taskId)).data.status === "in_review", "no-work should land in_review");
  assert.equal(bk.requests.length, 0, "backend must not be called when checkpoint says no work remains");
  const current = (await service.getTask(taskId)).data;
  assert.equal(current.executions.find((e) => e.id === resumed.executionId).outcome, "succeeded");
  assert.equal(current.executions.find((e) => e.id === resumed.executionId).noWork, true);
  assert.ok(current.executions.find((e) => e.id === resumed.executionId).checkpoint);
});

test("when resume fails in the DSH backend, a new agent is created and receives the handoff prompt", async (t) => {
  const { createDshExecutionBackend } = await import("../lib/host/dsh-execution-backend.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-handoff-fallback-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const task = (await service.dispatch("task.create", { title: "fallback task", status: "todo" })).data;
  await service.store.mutate("seed previous", (draft) => {
    const row = draft.tasks.find((candidate) => candidate.id === task.id);
    row.status = "in_progress";
    row.checklist = [{ id: "c1", text: "Implement remaining piece", checked: false }];
    row.nextSteps = ["finish the remaining piece"];
    row.executions = [{ id: "e-prev", outcome: "failed", attempt: 1, continuationRound: 0, sessionId: "sess-gone", errorMessage: "stream interrupted" }];
  });
  const followups = [], created = []; let resumeCalls = 0;
  const agent = { id: "sess-new", followup(message) { followups.push(message); }, whenIdle: async () => {}, cancel() {}, session: { snapshotEvents: () => [{ type: "turn/end", data: { reason: { kind: "completed" } } }] } };
  const agents = { async resume() { resumeCalls += 1; throw new Error("session gone"); }, async create(options) { created.push(options); return { agent, dispose: async () => {} }; }, get: () => undefined };
  const defaults = { provider: "host", model: "host-model", reasoningEffort: "high" };
  const backend = createDshExecutionBackend({
    agents, getService: (key) => key === "agentDefaultModel" ? { currentSelection: () => defaults } : undefined,
  });
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1 });
  service.executionEngine = engine;
  const resumed = await engine.resume("e-prev");
  await until(() => followups.length === 1, "new agent did not receive followup");
  const prompt = followups[0].content[0].text;
  assert.equal(resumeCalls, 1); assert.equal(created.length, 1, "resume failure falls back to a new session");
  assert.deepEqual(created[0].agentOptions, defaults);
  assert.doesNotMatch(prompt, /同一会话/);
  assert.match(prompt, /续跑交接包/);
  assert.match(prompt, /Implement remaining piece/);
  assert.match(prompt, new RegExp(`runId: ${resumed.executionId}`));
  assert.match(prompt, /不要重做/);
  await until(async () => (await service.getTask(task.id)).data.status === "in_review");
  const after = (await service.getTask(task.id)).data;
  assert.equal(after.executions.at(-1).sessionId, "sess-new");
  assert.deepEqual(after.executions.at(-1).model, defaults);
  assert.equal(after.model, undefined, "the default is not pinned to the task");
  assert.equal(after.executions[0].sessionId, "sess-gone", "history is preserved");
});
