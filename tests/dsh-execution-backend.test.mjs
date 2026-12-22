import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { completionFromSessionEvents, createDshExecutionBackend } from "../lib/host/dsh-execution-backend.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { classifyError } from "../lib/host/retry-policy.js";

const task = (overrides = {}) => ({
  schemaVersion: 3, id: "t-dsh", title: "DSH backend task", description: "", prompt: "do the thing", workspaceId: "ws", status: "todo",
  blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [], version: 1, createdAt: 1, updatedAt: 1,
  model: { provider: "fixture", model: "fixture-model", reasoningEffort: "high" }, presetId: "standard", workspacePath: "/synthetic/ws", ...overrides,
});

function fakeAgents() {
  const calls = { create: [], resume: [], followup: [], dispose: 0, cancel: [], cancelOptions: [] };
  let events = [{ type: "turn/end", data: { reason: { kind: "completed" } } }];
  let resolveIdle;
  const agent = {
    id: "sess-fake-1",
    followup(message) { calls.followup.push(message); },
    whenIdle() { return new Promise((resolve) => { resolveIdle = resolve; }); },
    cancel(cause, options) { calls.cancel.push(cause); calls.cancelOptions.push(options); },
    session: { snapshotEvents: () => events },
  };
  const handle = { agent, async dispose() { calls.dispose += 1; } };
  const agents = {
    async create(options) { calls.create.push(options); return handle; },
    async resume(options) { calls.resume.push(options); return handle; },
    get(id) { return id === agent.id ? agent : undefined; },
  };
  return { agents, agent, calls, resolveIdle: () => resolveIdle?.(), setEvents: (next) => { events = next; } };
}

const startRequest = (overrides = {}) => ({
  task: task(), executionId: "e-test", attempt: 1, continuationRound: 0, prompt: "do the thing", ...overrides,
});

test("completionFromSessionEvents maps completed, error, max-tokens and aborted", () => {
  assert.deepEqual(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "completed" } } }]), { ok: true });
  assert.match(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "error", error: { code: "rate_limit", message: "429" } } } }]).error, /rate_limit.*429/);
  assert.match(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "max-tokens" } } }]).error, /max-tokens/);
  assert.match(completionFromSessionEvents([{ type: "turn/end", data: { reason: { kind: "aborted", reason: { kind: "user" } } } }]).error, /user cancelled/);
  assert.match(completionFromSessionEvents([]).error, /no turn\/end/);
});

test("backend creates an agent with model/cwd, sends an identified user message, keeps the session live after completion", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  const handle = await backend.start({ task: task(), executionId: "e-1", attempt: 1, continuationRound: 0, prompt: "do the thing" });
  assert.equal(handle.sessionId, "sess-fake-1");
  assert.equal(fake.calls.create.length, 1);
  assert.equal(typeof fake.calls.create[0].sessionId, "string");
  assert.equal(fake.calls.create[0].meta.cwd, "/synthetic/ws");
  assert.equal(fake.calls.create[0].agentOptions.provider, "fixture");
  assert.equal(fake.calls.create[0].agentOptions.reasoningEffort, "high");
  const [message] = fake.calls.followup;
  assert.ok(typeof message.id === "string" && message.id.length > 0);
  assert.deepEqual(message, { id: message.id, role: "user", source: { kind: "user" }, content: [{ type: "text", text: "do the thing" }] });
  assert.equal(backend.isAlive("sess-fake-1"), true);
  let settled = false;
  const completion = handle.completion.then((value) => { settled = true; return value; });
  fake.resolveIdle();
  assert.deepEqual(await completion, { ok: true });
  assert.equal(settled, true); assert.equal(fake.calls.dispose, 0);
  await backend.dispose();
  assert.equal(fake.calls.dispose, 1);
});

test("finished and stopped sessions stay live so DSH keeps their sidebar rows; backend disposal releases owned handles", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  assert.equal(typeof backend.dispose, "function");
  const handle = await backend.start(startRequest());
  fake.resolveIdle();
  assert.deepEqual(await handle.completion, { ok: true });
  assert.equal(fake.calls.dispose, 0, "disposing would emit session/disposed and hide the row in the DSH sidebar");
  await backend.dispose();
  assert.equal(fake.calls.dispose, 1);
  await backend.dispose();
  assert.equal(fake.calls.dispose, 1, "disposal is idempotent");
});

test("retry borrows an idle desktop agent without reopening or disposing it, including a concurrent GUI restore", async () => {
  for (const race of [false, true]) {
    const fake = fakeAgents();
    fake.agent.status = "idle";
    fake.agent.whenIdle = async () => {};
    let open = !race;
    fake.agents.get = (id) => open && id === fake.agent.id ? fake.agent : undefined;
    fake.agents.resume = async () => {
      fake.calls.resume.push(true);
      open = true;
      throw Object.assign(new Error("write handle already owned"), { name: "SessionAlreadyOwnedError" });
    };
    const backend = createDshExecutionBackend({ agents: fake.agents });
    const request = startRequest({ resumeSessionId: fake.agent.id });
    const handle = await backend.start(request);
    assert.deepEqual(await handle.completion, { ok: true });
    assert.equal(fake.calls.resume.length, race ? 1 : 0);
    assert.equal(fake.calls.followup.length, 1);
    assert.equal(fake.calls.dispose, 0);
    fake.agent.status = "running";
    await assert.rejects(backend.start(request), /仍在运行/);
    assert.equal(fake.calls.create.length, 0);
  }
});

test("an idle desktop agent between Goal rounds cannot be hijacked by a retry", async () => {
  const fake = fakeAgents();
  fake.agent.status = "idle";
  const backend = createDshExecutionBackend({ agents: fake.agents, goals: {
    get: () => ({ id: "active", revision: 3, phase: "active", activation: "armed" }),
    clear: () => assert.fail("do not clear a running goal"),
    create: () => assert.fail("do not replace a running goal"),
  } });
  await assert.rejects(backend.start(startRequest({ resumeSessionId: fake.agent.id })), /进行中的目标/);
  assert.equal(fake.calls.create.length + fake.calls.resume.length + fake.calls.dispose, 0);
});

test("retry recognizes pending goals from pre-upgrade task prompts and never resubmits on a stale revision", async () => {
  for (const stale of [false, true]) {
    const fake = fakeAgents();
    let goal = { id: "g", revision: 7, phase: "active", activation: "disarmed", objective: "任务内容\n看板任务 t-dsh · 原标题\n验收标准：完成" };
    const calls = [];
    const backend = createDshExecutionBackend({ agents: fake.agents, goals: {
      get: () => goal,
      resume(agent, ref) {
        calls.push(ref);
        if (stale) throw new Error("GOAL_STALE_REVISION");
        return goal = { ...goal, revision: 8, activation: "armed" };
      },
      clear: () => assert.fail("must not delete goal"),
      create: () => assert.fail("must not create goal"),
    } });
    const started = backend.start(startRequest({ resumeSessionId: fake.agent.id, retry: { automatic: false },
      beforeSubmit: async () => { calls.push("record"); } }));
    if (stale) await assert.rejects(started, /GOAL_STALE_REVISION/);
    else {
      const handle = await started;
      goal = { ...goal, phase: "complete", activation: "disarmed" };
      fake.resolveIdle();
      assert.deepEqual(await handle.completion, { ok: true });
    }
    assert.deepEqual(calls, ["record", { id: "g", revision: 7 }]);
    assert.equal(fake.calls.followup.length + fake.calls.create.length + fake.calls.dispose, 0);
  }
});

test("automatic retries leave paused, blocked, exhausted, replaced and concurrently edited goals untouched", async () => {
  for (const change of [{ phase: "paused" }, { phase: "blocked" }, { roundsStarted: 20 }, { id: "replacement" }, { phase: "complete" }, {}]) {
    const fake = fakeAgents();
    let goal = { id: "g", revision: 7, phase: "active", activation: "disarmed", maxGoalRounds: 20, roundsStarted: 1, ...change };
    const mutations = [];
    const backend = createDshExecutionBackend({ agents: fake.agents, goals: {
      get: () => goal, clear: () => mutations.push("clear"), create: () => mutations.push("create"), resume: () => mutations.push("resume"),
    } });
    await assert.rejects(backend.start(startRequest({
      resumeSessionId: fake.agent.id, retry: { automatic: true, goalId: "g" },
      beforeSubmit: async () => { if (!Object.keys(change).length) goal = { ...goal, revision: 8 }; },
    })), /目标/);
    assert.deepEqual(mutations, []);
    assert.equal(fake.calls.followup.length, 0);
  }
});

test("locked or temporarily unreadable sessions never spawn a duplicate", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  for (const message of ["session is already owned by an active write handle", "storage timeout", "permission denied"]) {
    fake.agents.resume = async () => { throw new Error(message); };
    await assert.rejects(backend.start(startRequest({ resumeSessionId: "sess-old" })), new RegExp(message));
  }
  assert.equal(fake.calls.create.length, 0);
  assert.equal(fake.calls.followup.length, 0);
});

test("backend resumes the previous session when possible and falls back to create on missing session", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents });
  const first = await backend.start({ task: task(), executionId: "e-1", attempt: 1, continuationRound: 0, prompt: "again", resumeSessionId: "sess-old" });
  assert.equal(fake.calls.resume.length, 1); assert.equal(fake.calls.resume[0].resumeSessionId, "sess-old"); assert.equal(fake.calls.create.length, 0);
  fake.resolveIdle();
  await first.completion;
  const failingResume = { ...fake.agents, resume: async () => { throw new Error("session is gone"); }, get: () => undefined };
  const backend2 = createDshExecutionBackend({ agents: failingResume });
  const second = await backend2.start({ task: task(), executionId: "e-2", attempt: 2, continuationRound: 1, prompt: "new session", resumeSessionId: "sess-old" });
  fake.resolveIdle();
  assert.deepEqual(await second.completion, { ok: true });
  assert.equal(fake.calls.create.length, 1, "failed resume falls back to a new session");
  assert.notEqual(fake.calls.followup[0].id, fake.calls.followup[1].id);
});

test("host defaults supply model and mounted preset; pinned model overrides replay on resume", async () => {
  const fake = fakeAgents();
  const calls = [];
  const defaults = { provider: "host", model: "default", reasoningEffort: "medium" };
  const services = {
    agentDefaultModel: { currentSelection() { calls.push("model"); return defaults; } },
    agentPresets: {
      async resolve(id) { calls.push(["resolve", id]); return { id: id || "host-preset" }; },
      async mount(ctx, id) { calls.push(["mount", ctx, id]); },
    },
  };
  fake.agent.model = { select(model) { calls.push(["select", model]); } };
  for (const op of ["create", "resume"]) {
    const factory = fake.agents[op];
    fake.agents[op] = async (options) => {
      await options.setup(`${op}-scope`, fake.agent);
      return factory(options);
    };
  }
  const backend = createDshExecutionBackend({ agents: fake.agents, getService: (name) => services[name] });
  const first = await backend.start(startRequest({ task: task({ model: null, presetId: "" }) }));
  assert.deepEqual(fake.calls.create[0].agentOptions, defaults);
  assert.deepEqual(fake.calls.create[0].meta, { cwd: "/synthetic/ws", agentPreset: "host-preset" });
  assert.ok(calls.some((call) => call[0] === "mount" && call[1] === "create-scope" && call[2] === "host-preset"));
  fake.resolveIdle();
  await first.completion;
  const second = await backend.start(startRequest({ resumeSessionId: "sess-old" }));
  assert.deepEqual(fake.calls.resume[0].agentOptions, task().model);
  assert.deepEqual(calls.slice(-3), [["resolve", "standard"], ["mount", "resume-scope", "standard"], ["select", task().model]]);
  assert.equal(calls.filter((call) => call === "model").length, 1);
  fake.resolveIdle();
  await second.completion;
});

test("fresh and resumed agents get the current default before dispatch even if agentOptions were ignored", async () => {
  const fake = fakeAgents();
  let current;
  let model = "first";
  const seen = [];
  fake.agent.model = { current: () => current, select: (next) => { current = next; } };
  fake.agent.followup = () => seen.push(current);
  const backend = createDshExecutionBackend({
    agents: fake.agents,
    getService: (key) => key === "agentDefaultModel" ? { currentSelection: () => ({ provider: "host", model }) } : undefined,
  });
  for (const resumeSessionId of [undefined, "sess-fake-1"]) {
    const handle = await backend.start(startRequest({ task: task({ model: null }), resumeSessionId }));
    assert.deepEqual(seen.at(-1), { provider: "host", model });
    fake.resolveIdle();
    await handle.completion;
    model = "second";
  }
  assert.equal(seen.length, 2);
});

test("no usable model prevents dispatch instead of creating a failed turn; valid resumed selection still works", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({
    agents: fake.agents, getService: (key) => key === "agentDefaultModel" ? { currentSelection: () => ({ provider: " ", model: "" }) } : undefined,
  });
  await assert.rejects(backend.start(startRequest({ task: task({ model: null }) })), /DSH.*默认模型.*统一设置/);
  assert.equal(fake.calls.followup.length, 0);
  assert.equal(fake.calls.create.length, 0);
  fake.agent.model = { current: () => ({ provider: "host", model: "recorded" }) };
  const handle = await backend.start(startRequest({ task: task({ model: null }), resumeSessionId: "sess-old" }));
  assert.equal(fake.calls.followup.length, 1);
  fake.resolveIdle();
  await handle.completion;
});

test("resume ignores historical turn ends and cannot run in a previous worktree", async () => {
  const fake = fakeAgents();
  const reads = [];
  fake.agent.session = {
    seq: 44, header: { cwd: "/synthetic/ws", agentPreset: "standard" },
    readEvents: async (from) => { reads.push(from); return from === 44 ? [] : [{ type: "turn/end", data: { reason: { kind: "completed" } } }]; },
  };
  const backend = createDshExecutionBackend({ agents: fake.agents });
  const handle = await backend.start(startRequest({ resumeSessionId: "sess-old" }));
  fake.resolveIdle();
  assert.match((await handle.completion).error, /no turn\/end/);
  assert.deepEqual(reads, [44]);
  fake.agent.session.header.cwd = "/different/worktree";
  await assert.rejects(fake.calls.resume[0].setup({}, fake.agent), /workspace or preset changed/);
  const next = await backend.start(startRequest({ resumeSessionId: "sess-old" }));
  assert.equal(fake.calls.create.length, 1);
  assert.equal(fake.calls.create[0].meta.cwd, "/synthetic/ws");
  assert.equal(fake.calls.dispose, 1, "incompatible resumed handle released before fallback");
  fake.resolveIdle();
  await next.completion;
});

test("permission setup errors abort before dispatch and release the owned handle", async () => {
  const fake = fakeAgents();
  const backend = createDshExecutionBackend({ agents: fake.agents, async applyPermission() { throw new Error("permission denied"); } });
  await assert.rejects(backend.start(startRequest({ task: task({ permission: "read-only" }) })), /permission denied/);
  assert.equal(fake.calls.followup.length, 0);
  assert.equal(fake.calls.dispose, 1);
});

test("title the live session before Goal dispatch; keep custom titles, skip archived sessions and tolerate missing titles", async () => {
  for (const mode of ["new", "archived", "renamed", "untitled", "unavailable"]) {
    const fake = fakeAgents();
    const session = { id: fake.agent.id };
    const calls = [];
    fake.agent.whenIdle = async () => {};
    const services = {
      sessions: { get: (id) => id === session.id ? session : undefined },
      sessionTitle: {
        get: () => mode === "renamed" ? { title: "自定义" } : undefined,
        rename(live, title) {
          assert.equal(live, session);
          calls.push(title);
          if (mode === "unavailable") throw new Error("title service stopped");
        },
      },
    };
    let goal;
    const backend = createDshExecutionBackend({
      agents: fake.agents, getService: (key) => services[key], isArchived: () => mode === "archived",
      goals: { get: () => goal, create() { calls.push("goal"); return goal = { id: "g", phase: "complete" }; } },
    });
    const handle = await backend.start(startRequest({
      resumeSessionId: mode === "new" ? undefined : "previous",
      beforeSubmit: async () => calls.push("record"),
    }));
    assert.deepEqual(await handle.completion, { ok: true });
    assert.deepEqual(calls, [...(mode === "renamed" ? [] : [task().title]), "record", "goal"]);
    assert.equal(fake.calls.create.length, ["new", "archived"].includes(mode) ? 1 : 0);
    assert.equal(fake.calls.followup.length, 0);
  }
});

test("adoption follows the live Goal without submitting work and fills a missing title", async () => {
  const fake = fakeAgents();
  const titles = [];
  const services = {
    sessions: { get: () => fake.agent.session },
    sessionTitle: { get: () => undefined, rename: (_, title) => titles.push(title) },
  };
  const goal = { id: "live", phase: "active", activation: "armed" };
  const backend = createDshExecutionBackend({ agents: fake.agents, getService: (name) => services[name],
    goals: { get: () => goal, create: () => assert.fail("must never start a second goal") } });
  const handle = backend.adopt(fake.agent.id, 0, "已有任务");
  assert.deepEqual(titles, ["已有任务"]);
  goal.phase = "complete";
  fake.resolveIdle();
  assert.deepEqual(await handle.completion, { ok: true });
  assert.equal(fake.calls.create.length + fake.calls.resume.length + fake.calls.followup.length, 0);
});

test("fake-agents Engine end-to-end: execution.start → in_review → done, and error outcome waits for human", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-dsh-agent-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger.json") }) });
  await service.init();
  const fake = fakeAgents();
  fake.agent.whenIdle = async () => {};
  const backend = createDshExecutionBackend({ agents: fake.agents });
  const engine = new ExecutionEngine({ service, backend, maxConcurrent: 1 });
  service.executionEngine = engine;
  const created = (await service.dispatch("task.create", { title: "real wire fixture", status: "todo", model: task().model })).data;
  const started = await service.dispatch("execution.start", { id: created.id, ifVersion: created.version });
  await engine.waitForIdle();
  let current = (await service.getTask(created.id)).data;
  assert.equal(current.status, "in_review");
  assert.equal(current.executions.find((execution) => execution.id === started.data.executionId).outcome, "succeeded");
  const accepted = await service.dispatch("task.accept", { id: created.id, ifVersion: current.version });
  assert.equal(accepted.data.status, "done");

  const fakeError = fakeAgents(); fakeError.setEvents([{ type: "turn/end", data: { reason: { kind: "error", error: { code: "rate_limit", message: "429 too many" } } } }]);
  fakeError.agent.whenIdle = async () => {};
  const failureService = new TaskCenterService({ store: new LedgerStore({ filePath: path.join(home, "ledger2.json") }) }); await failureService.init();
  const failureEngine = new ExecutionEngine({ service: failureService, backend: createDshExecutionBackend({ agents: fakeError.agents }), maxConcurrent: 1 });
  failureService.executionEngine = failureEngine;
  const failing = (await failureService.dispatch("task.create", { title: "error fixture", status: "todo", model: task().model })).data;
  await failureService.dispatch("execution.start", { id: failing.id, ifVersion: failing.version });
  await failureEngine.waitForIdle();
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
  assert.equal(settled, true); assert.equal(fake.calls.dispose, 0);
  await backend.dispose();
  assert.equal(fake.calls.dispose, 1);
});

test("rejected goal falls back to one user prompt only if no armed goal was committed", async () => {
  for (const committed of [false, true]) {
    const fake = fakeAgents();
    let current;
    const goals = {
      get: () => current,
      create() {
        if (committed) current = { id: "goal-1", phase: "active", activation: "armed" };
        throw new Error("goal service rejected request");
      },
    };
    const backend = createDshExecutionBackend({ agents: fake.agents, goals });
    if (committed) {
      await assert.rejects(backend.start(startRequest()), /goal service rejected/);
      assert.equal(fake.calls.followup.length, 0);
      assert.equal(fake.calls.dispose, 1);
    } else {
      const handle = await backend.start(startRequest());
      assert.equal(fake.calls.followup.length, 1);
      assert.equal(fake.calls.followup[0].role, "user");
      fake.resolveIdle();
      assert.deepEqual(await handle.completion, { ok: true });
      assert.equal(fake.calls.dispose, 0);
    }
  }
});

test("idle between goal rounds: cancel disarms the driver and wins over a completed turn", async () => {
  const fake = fakeAgents();
  const goal = { id: "goal-1", revision: 1, phase: "active", activation: "armed", roundsStarted: 1 };
  const goals = {
    create: () => goal, get: () => goal,
    disarm() { goal.activation = "disarmed"; },
  };
  const backend = createDshExecutionBackend({ agents: fake.agents, goals });
  const handle = await backend.start(startRequest());
  handle.cancel();
  assert.equal(goal.activation, "disarmed");
  assert.deepEqual(fake.calls.cancel, [{ kind: "user" }]);
  fake.resolveIdle();
  assert.deepEqual(await handle.completion, { ok: false, error: "user cancelled" });
  assert.equal(fake.calls.dispose, 0);
});

test("user stop pauses the live DSH goal instead of archiving or only disarming it, and a manual retry resumes it", async () => {
  const fake = fakeAgents();
  let goal = { id: "goal-1", revision: 1, phase: "active", activation: "armed", roundsStarted: 1, maxGoalRounds: 20 };
  const calls = [];
  let created = false;
  const goals = {
    create: () => { created = true; return goal; },
    get: () => created ? goal : undefined,
    pause(agent, ref) {
      calls.push(["pause", ref]);
      assert.equal(agent, fake.agent);
      goal = { ...goal, phase: "paused", activation: "disarmed", revision: goal.revision + 1 };
      return { ...goal };
    },
    disarm() { calls.push(["disarm"]); goal = { ...goal, activation: "disarmed" }; },
    resume(agent, ref) {
      calls.push(["resume", ref]);
      goal = { ...goal, phase: "active", activation: "armed", revision: goal.revision + 1 };
      return { ...goal };
    },
    clear: () => assert.fail("must not clear a paused goal"),
  };
  const backend = createDshExecutionBackend({ agents: fake.agents, goals, goalPollMs: 1, goalIdleGraceMs: 1000 });
  const handle = await backend.start(startRequest());
  handle.cancel();
  assert.deepEqual(calls, [["pause", { id: "goal-1", revision: 1 }]]);
  assert.equal(goal.phase, "paused");
  assert.equal(goal.activation, "disarmed");
  assert.deepEqual(fake.calls.cancel, [{ kind: "user" }]);
  assert.deepEqual(fake.calls.cancelOptions, [{ keepInbox: true }]);
  fake.resolveIdle();
  assert.deepEqual(await handle.completion, { ok: false, error: "user cancelled" });
  assert.equal(fake.calls.dispose, 0, "a stopped session stays live and visible in the sidebar");

  fake.agent.whenIdle = async () => {};
  const next = await backend.start(startRequest({
    resumeSessionId: fake.agent.id, executionId: "e-test-2",
    retry: { automatic: false, goalId: "goal-1" },
  }));
  assert.deepEqual(calls.at(-1), ["resume", { id: "goal-1", revision: 2 }]);
  goal = { ...goal, phase: "complete", revision: goal.revision + 1 };
  assert.deepEqual(await next.completion, { ok: true });
});

test("user stop falls back to disarming when the goals service cannot pause", async () => {
  const fake = fakeAgents();
  const goal = { id: "goal-1", revision: 1, phase: "active", activation: "armed", roundsStarted: 1 };
  let disarmed = 0;
  let created = false;
  const goals = { create: () => { created = true; return goal; }, get: () => created ? goal : undefined, disarm() { disarmed += 1; goal.activation = "disarmed"; } };
  const backend = createDshExecutionBackend({ agents: fake.agents, goals });
  const handle = await backend.start(startRequest());
  handle.cancel();
  assert.equal(disarmed, 1);
  assert.deepEqual(fake.calls.cancel, [{ kind: "user" }]);
  fake.resolveIdle();
  assert.deepEqual(await handle.completion, { ok: false, error: "user cancelled" });
});

test("goal settlement fails closed on disarm, stalled driver, lost/replaced goal and respects current turn errors", async () => {
  const goal = { id: "goal-1", revision: 1, phase: "active", activation: "armed", roundsStarted: 1 };
  for (const [current, reason, expected] of [
    [{ ...goal, activation: "disarmed" }, "completed", /disarmed/],
    [goal, "completed", /no progress/],
    [{ ...goal, roundsStarted: 0 }, "completed", /driver did not start/],
    [{ ...goal, phase: "paused" }, "completed", /paused/],
    [undefined, "completed", /missing|cleared/],
    [{ ...goal, id: "other", phase: "complete" }, "completed", /replaced/],
    [{ ...goal, activation: "disarmed" }, "max-tokens", /max-tokens/],
    [{ ...goal, phase: "complete" }, "error", /429/],
    [{ ...goal, phase: "blocked", blockedReason: { code: "round-limit", message: "Goal reached its configured limit of 20 rounds." } }, "completed", /round-limit/],
  ]) {
    const fake = fakeAgents();
    fake.agent.whenIdle = async () => {};
    fake.setEvents([{ type: "turn/end", data: { reason: { kind: reason, error: { code: "rate_limit", message: "429" } } } }]);
    let created = false;
    const goals = { create() { created = true; return goal; }, get: () => created ? current : undefined };
    const backend = createDshExecutionBackend({ agents: fake.agents, goals, goalPollMs: 1, goalIdleGraceMs: 3 });
    const handle = await backend.start(startRequest());
    const result = await handle.completion;
    assert.equal(result.ok, false);
    assert.match(result.error, expected);
    if (current?.phase === "blocked") assert.equal(classifyError(result.error), "context");
    assert.equal(fake.calls.followup.length, 0);
    assert.equal(fake.calls.dispose, 0);
  }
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
  const attached = [];
  const titles = [];
  fake.agent.whenIdle = async () => {};
  let injectDefault;
  let service;
  mod.apply({
    logger: { info() {}, warn() {} }, provide: (_name, value) => { service = value; }, effect: () => {},
    inject: (deps, callback) => {
      if (deps[0] === "agentDefaultModel") injectDefault = callback;
      if (deps[0] === "workspaceRegistry") {
        callback({
          workspaceRegistry: { get: (id) => (id === "ws-real" ? {
            id, path: "/synthetic/workspace-root", title: "Real", attachSession: async (sessionId) => { attached.push(sessionId); },
          } : undefined), list: () => [] },
          effect: (inner) => { inner(); },
        });
      }
      if (deps[0] === "agents") {
        callback({
          agents: fake.agents,
          effect: (inner) => { inner(); },
          get: (name) => {
            if (name === "permissionPresets") return { set: (session, permission) => applied.push({ session, permission }) };
            if (name === "sessionTitle") return { rename: (session, title) => titles.push([session.id, title]) };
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
  await service.executionEngine.waitForIdle();
  assert.equal(fake.calls.create.length, 1);
  assert.equal(fake.calls.create[0].meta.cwd, "/synthetic/workspace-root");
  assert.equal(fake.calls.create[0].agentOptions.provider, "fixture-model-provider");
  assert.equal(applied.length, 1);
  assert.equal(applied[0].session.id, "sess-fake-1");
  assert.equal(applied[0].permission, "read-only");
  assert.deepEqual(titles, [["sess-fake-1", task.title]]);
  assert.deepEqual(attached, ["sess-fake-1"]);
  const inherit = (await service.dispatch("task.create", { title: "follow DSH", status: "todo", workspaceId: "ws-real" })).data;
  await service.executionEngine.startTask(inherit.id);
  await service.executionEngine.waitForIdle();
  const waiting = (await service.getTask(inherit.id)).data;
  assert.match(waiting.waitingReason, /DSH 默认模型/);
  assert.equal(waiting.executions.at(-1).errorCategory, "config_permission");
  assert.equal(fake.calls.create.length, 1, "no model-less agent was created");
  const defaults = { provider: "dsh", model: "default" };
  injectDefault({ agentDefaultModel: { currentSelection: () => defaults } });
  await service.dispatch("task.retry_continue", { id: inherit.id, ifVersion: waiting.version });
  await service.executionEngine.waitForIdle();
  assert.deepEqual(fake.calls.create.at(-1).agentOptions, defaults);
  const retried = (await service.getTask(inherit.id)).data;
  assert.equal(retried.status, "in_review");
  assert.equal(retried.waitingForHuman, false);
  assert.deepEqual(retried.executions.at(-1).model, defaults);
});
