import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { completionFromSessionEvents, createDshExecutionBackend } from "../lib/host/dsh-execution-backend.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

const task = (overrides = {}) => ({
  schemaVersion: 3, id: "t-dsh", title: "DSH backend task", description: "", prompt: "do the thing", workspaceId: "ws", status: "todo",
  blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [], version: 1, createdAt: 1, updatedAt: 1,
  model: { provider: "fixture", model: "fixture-model", reasoningEffort: "high" }, presetId: "standard", workspacePath: "/synthetic/ws", ...overrides,
});

function fakeAgents() {
  const calls = { create: [], resume: [], followup: [], dispose: 0, cancel: [] };
  let events = [{ type: "turn/end", data: { reason: { kind: "completed" } } }];
  let resolveIdle;
  const agent = {
    id: "sess-fake-1",
    followup(message) { calls.followup.push(message); },
    whenIdle() { return new Promise((resolve) => { resolveIdle = resolve; }); },
    cancel(cause) { calls.cancel.push(cause); },
    session: { snapshotEvents: () => events },
  };
  const handle = { agent, async dispose() { calls.dispose += 1; } };
  const agents = {
    async create(options) { calls.create.push(options); return handle; },
    async resume(options) { calls.resume.push(options); return handle; },
    get(id) { return id === agent.id ? agent : undefined; },
  };
  return { agents, calls, resolveIdle: () => resolveIdle?.(), setEvents: (next) => { events = next; } };
}

test("completionFromSessionEvents maps completed, error, max-tokens and aborted", () => {
  assert.deepEqual(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "completed" } } }]), { ok: true });
  assert.match(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "error", error: { code: "rate_limit", message: "429" } } } }]).error, /rate_limit.*429/);
  assert.match(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "max-tokens" } } }]).error, /max-tokens/);
  assert.match(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "aborted", reason: { kind: "user" } } } }]).error, /user cancelled/);
  assert.match(completionFromSessionEvents([]).error, /no turn\/end/);
});

test("backend creates an agent with model/cwd, follows up, reads the turn end, disposes and supports cancel/isAlive", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  const handle = await backend.start({ task: task(), executionId: "e-1", attempt: 1, continuationRound: 0, prompt: "do the thing" });
  assert.equal(handle.sessionId, "sess-fake-1");
  assert.equal(fake.calls.create.length, 1);
  assert.equal(typeof fake.calls.create[0].sessionId, "string");
  assert.equal(fake.calls.create[0].meta.cwd, "/synthetic/ws");
  assert.equal(fake.calls.create[0].agentOptions.provider, "fixture");
  assert.equal(fake.calls.create[0].agentOptions.reasoningEffort, "high");
  assert.equal(fake.calls.followup[0].content[0].text, "do the thing");
  assert.equal(backend.isAlive("sess-fake-1"), true);
  handle.cancel();
  assert.deepEqual(fake.calls.cancel, [{ kind: "user" }]);
  let settled = false;
  const completion = handle.completion.then((value) => { settled = true; return value; });
  fake.resolveIdle();
  assert.deepEqual(await completion, { ok: true });
  assert.equal(settled, true); assert.equal(fake.calls.dispose, 1);
});

test("backend resumes the previous session when possible and falls back to create on resume failure", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  await backend.start({ task: task(), executionId: "e-1", attempt: 1, continuationRound: 0, prompt: "again", resumeSessionId: "sess-old" });
  assert.equal(fake.calls.resume.length, 1); assert.equal(fake.calls.resume[0].resumeSessionId, "sess-old"); assert.equal(fake.calls.create.length, 0);
  fake.resolveIdle();
  const failingResume = { ...fake.agents, resume: async () => { throw new Error("session is gone"); }, get: () => undefined };
  const backend2 = createDshExecutionBackend({ agents: failingResume });
  await backend2.start({ task: task(), executionId: "e-2", attempt: 2, continuationRound: 1, prompt: "new session", resumeSessionId: "sess-old" });
  await new Promise((resolve) => setTimeout(resolve, 10)); // allow background completion to settle
  assert.equal(fake.calls.create.length, 1, "failed resume falls back to a new session");
});

test("fake-agents Engine end-to-end: execution.start → in_review → done, and error outcome waits for human", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-dsh-agent-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1 });
  service.executionEngine = engine;
  const created = (await service.dispatch("task.create", { title: "real wire fixture", status: "todo" })).data;
  const started = await service.dispatch("execution.start", { id: created.id, ifVersion: created.version });
  await new Promise((resolve) => setTimeout(resolve, 20));
  fake.resolveIdle();
  await engine.waitForIdle();
  let current = (await service.getTask(created.id)).data;
  assert.equal(current.status, "in_review");
  assert.equal(current.executions.find((execution) => execution.id === started.data.executionId).outcome, "succeeded");
  const accepted = await service.dispatch("task.accept", { id: created.id, ifVersion: current.version });
  assert.equal(accepted.data.status, "done");

  const fakeError = fakeAgents(); fakeError.setEvents([{ type: "turn/end", data: { reason: { kind: "error", error: { code: "rate_limit", message: "429 too many" } } } }]);
  const failureService = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger2.json") }) }); await failureService.init();
  const failureEngine = new ExecutionEngine({ service: failureService, backend: createDshExecutionBackend({ agents: fakeError.agents }), maxConcurrent: 1 });
  failureService.executionEngine = failureEngine;
  const failing = (await failureService.dispatch("task.create", { title: "error fixture", status: "todo" })).data;
  await failureService.dispatch("execution.start", { id: failing.id, ifVersion: failing.version });
  await new Promise((resolve) => setTimeout(resolve, 20));
  fakeError.resolveIdle(); await failureEngine.waitForIdle();
  const failed = (await failureService.getTask(failing.id)).data;
  assert.equal(failed.status, "in_progress");
  assert.equal(failed.waitingForHuman, true);
  assert.match(failed.waitingReason, /429 too many/);
  assert.equal(failed.executions[0].outcome, "failed");
});

test("host entry wires ExecutionEngine with maxConcurrent 3 when agents are injected", async (t) => {
  const previous = process.env.DSH_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-dsh-entry-"));
  process.env.DSH_HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });
  const mod = await import("../lib/index.js");
  const fake = fakeAgents();
  let service;
  mod.apply({
    logger: { info() {}, warn() {} }, provide: (_name, value) => { service = value; }, effect: () => {},
    inject: (deps, callback) => {
      if (deps[0] === "agents") callback({ agents: fake.agents, effect: (inner) => { inner(); } });
    },
  });
  assert.equal(typeof service.executionEngine?.startTask, "function");
  assert.equal(service.executionEngine.maxConcurrent, 3);
  await service.ready();
});

test("goal-armed backend creates a Goal instead of followup, waits across rounds and resolves when the goal completes", async () => {
  const fake = fakeAgents();
  let goal = { id: "goal-1", revision: 3, phase: "paused", activation: "disarmed", roundsStarted: 0, maxGoalRounds: 20 };
  const created = [], cleared = [];
  const goals = {
    get() { return { ...goal }; },
    clear(agent, ref) { cleared.push(ref); goal = { ...goal, phase: "complete", revision: goal.revision + 1 }; return {}; },
    create(agent, request) { created.push({ agent, request }); goal = { ...goal, id: "goal-2", revision: 4, phase: "active", activation: "armed", roundsStarted: 0 }; return { ...goal }; },
  };
  const backend = createDshExecutionBackend({ agents: fake.agents, goals, goalPollMs: 2, goalIdleGraceMs: 1000 });
  const handle = await backend.start({ task: task(), executionId: "e-goal", attempt: 1, continuationRound: 0, prompt: "execute the whole goal" });
  assert.equal(cleared.length, 1); assert.deepEqual(cleared[0], { id: "goal-1", revision: 3 });
  assert.equal(created.length, 1); assert.equal(created[0].request.objective, "execute the whole goal"); assert.equal(created[0].request.maxGoalRounds, 20);
  assert.equal(fake.calls.followup.length, 0, "goal round driver starts the work; no duplicate user followup");
  let settled = false; handle.completion.then(() => { settled = true; });
  fake.resolveIdle();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(settled, false, "an active armed goal is not treated as a completed execution");
  goal = { ...goal, phase: "complete", revision: 5, roundsStarted: 1 };
  fake.resolveIdle();
  assert.deepEqual(await handle.completion, { ok: true });
  assert.equal(settled, true); assert.equal(fake.calls.dispose, 1);
});

test("backend applies the task permission to the created session when a hook is provided", async () => {
  const fake = fakeAgents();
  const applied = [];
  const backend = createDshExecutionBackend({ agents: fake.agents, applyPermission: (sessionId, permission) => applied.push({ sessionId, permission }) });
  const handle = await backend.start({ task: task({ permission: "read-only" }), executionId: "e-perm", attempt: 1, continuationRound: 0, prompt: "do it" });
  assert.deepEqual(applied, [{ sessionId: "sess-fake-1", permission: "read-only" }]);
  fake.resolveIdle();
  await handle.completion;
});

test("host entry passes workspace cwd, applies permission and starts the scheduler", async (t) => {
  const previous = process.env.DSH_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-dsh-entry-wiring-"));
  process.env.DSH_HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous; fs.rmSync(home, { recursive: true, force: true }); });
  const mod = await import("../lib/index.js");
  const fake = fakeAgents();
  const applied = [];
  let service;
  mod.apply({
    logger: { info() {}, warn() {} }, provide: (_name, value) => { service = value; }, effect: () => {},
    inject: (deps, callback) => {
      if (deps[0] === "workspaceRegistry") {
        callback({
          workspaceRegistry: { get: (id) => (id === "ws-real" ? { id, path: "/synthetic/workspace-root", title: "Real" } : undefined), list: () => [] },
          effect: (inner) => { inner(); },
        });
      }
      if (deps[0] === "agents") {
        callback({
          agents: fake.agents,
          effect: (inner) => { inner(); },
          get: (name) => {
            if (name === "permissionPresets") return { set: (session, permission) => applied.push({ session, permission }) };
            if (name === "sessions") return { get: (id) => (id === "sess-fake-1" ? { id } : undefined) };
            return undefined;
          },
        });
      }
    },
  });
  await service.ready();
  assert.ok(service.scheduler, "host entry must create and start the scheduler");
  assert.equal(typeof service.scheduler.tick, "function");
  const task = (await service.dispatch("task.create", {
    title: "cwd + permission", status: "todo", workspaceId: "ws-real", permission: "read-only",
    model: { provider: "fixture-model-provider", model: "fixture-model" },
  })).data;
  await service.executionEngine.startTask(task.id);
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && fake.calls.create.length === 0) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.equal(fake.calls.create.length, 1);
  assert.equal(fake.calls.create[0].meta.cwd, "/synthetic/workspace-root");
  assert.equal(fake.calls.create[0].agentOptions.provider, "fixture-model-provider");
  assert.equal(applied.length, 1);
  assert.equal(applied[0].session.id, "sess-fake-1");
  assert.equal(applied[0].permission, "read-only");
  fake.resolveIdle();
  await service.executionEngine.waitForIdle();
});
