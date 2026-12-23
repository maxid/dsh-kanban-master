import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";
import { ExecutionEngine } from "../lib/host/execution.js";
import { DEFAULT_RETRY_POLICY } from "../lib/host/retry-policy.js";

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-clear-waiting-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  let now = 1_700_000_000_000;
  const service = new TaskCenterService({
    store: new LedgerStore({ filePath: path.join(home, "ledger.json"), now: () => now }),
    now: () => now,
  });
  await service.init();
  const create = async (title, workspaceId, patch = {}) => {
    const created = (await service.dispatch("task.create", { title, workspaceId, status: "todo" })).data;
    await service.store.mutateTask(created.id, created.version, "seed waiting", (task) => {
      task.waitingForHuman = true;
      task.waitingReason = "needs human";
      Object.assign(task, patch);
      task.version += 1;
    });
    return service.snapshot().tasks.find((task) => task.id === created.id);
  };
  return { service, create, tick: () => { now += 1000; }, now: () => now };
}

test("task.clear_waiting clears waiting flags for one workspace, audits and wakes the queue", async (t) => {
  const { service, create, tick, now } = await setup(t);
  const a = await create("A waiting", "ws-a");
  const b = await create("B blocked waiting", "ws-a", {
    blocked: true,
    retryState: { transientRetries: 3, continuationRound: 2, noProgressStreak: 1 },
    executions: [{ id: "e-b", outcome: "failed", attempt: 1 }],
  });
  const other = await create("Other workspace", "ws-b");
  const trashed = await create("Trashed waiting", "ws-a");
  await service.store.mutateTask(trashed.id, trashed.version, "trash waiting", (task) => {
    task.trashedAt = now();
    task.version += 1;
  });
  let wakes = 0;
  const recovers = [];
  service.executionEngine = {
    wakeQueue() { wakes += 1; },
    async recoverRetryableFailures(options) { recovers.push(options); return 1; },
  };
  const beforeRevision = service.revision;
  tick();

  const out = await service.dispatch("task.clear_waiting", { workspaceId: "ws-a" });
  assert.equal(out.data.cleared, 2);
  assert.equal(out.data.workspaceId, "ws-a");
  assert.equal(out.data.retried, 1);
  assert.deepEqual(new Set(out.data.taskIds), new Set([a.id, b.id]));
  assert.ok(out.revision > beforeRevision);
  assert.equal(wakes, 1);
  assert.equal(recovers.length, 1);
  assert.equal(recovers[0].immediate, true);
  assert.deepEqual(new Set(recovers[0].taskIds), new Set([a.id, b.id]));

  const snapshot = service.snapshot();
  for (const id of [a.id, b.id]) {
    const task = snapshot.tasks.find((row) => row.id === id);
    assert.equal(task.waitingForHuman, false);
    assert.equal(task.waitingReason, undefined);
    assert.equal(task.version, 3);
    assert.equal(task.updatedAt, now());
    assert.deepEqual(task.updatedBy, { kind: "user" });
    assert.ok(task.history.some((entry) => entry.kind === "waiting_cleared" && entry.by === "user" && entry.at === now()));
  }
  const clearedB = snapshot.tasks.find((row) => row.id === b.id);
  assert.equal(clearedB.blocked, true);
  assert.equal(clearedB.retryState.transientRetries, 0);
  assert.equal(clearedB.retryState.continuationRound, 0);
  assert.equal(clearedB.retryState.noProgressStreak, 0);
  assert.equal(typeof clearedB.retryState.lastResetAt, "number");
  assert.ok(clearedB.history.some((entry) => entry.kind === "retry_budget_reset"));
  assert.equal(clearedB.executions[0].id, "e-b");

  const untouchedA = service.snapshot().tasks.find((row) => row.id === other.id);
  assert.equal(untouchedA.waitingForHuman, true);
  assert.equal(untouchedA.version, 2);
  const untouchedTrashed = service.snapshot().tasks.find((row) => row.id === trashed.id);
  assert.equal(untouchedTrashed.waitingForHuman, true);

  const again = await service.dispatch("task.clear_waiting", { workspaceId: "ws-a" });
  assert.equal(again.data.cleared, 0);
  assert.equal(again.data.retried, 0);
  assert.deepEqual(again.data.taskIds, []);
  assert.equal(again.revision, out.revision);
  assert.equal(wakes, 1);
  assert.equal(recovers.length, 1);
});

test("task.clear_waiting without workspaceId clears every non-trashed workspace", async (t) => {
  const { service, create, now } = await setup(t);
  const a = await create("A waiting", "ws-a");
  const b = await create("B waiting", "ws-b");
  const trashed = await create("Trashed", "ws-b");
  await service.store.mutateTask(trashed.id, trashed.version, "trash waiting", (task) => {
    task.trashedAt = now();
    task.version += 1;
  });

  const out = await service.dispatch("task.clear_waiting", {});
  assert.equal(out.data.cleared, 2);
  assert.equal(out.data.workspaceId, undefined);
  assert.deepEqual(new Set(out.data.taskIds), new Set([a.id, b.id]));
  for (const id of [a.id, b.id]) {
    assert.equal(service.snapshot().tasks.find((row) => row.id === id).waitingForHuman, false);
  }
  assert.equal(service.snapshot().tasks.find((row) => row.id === trashed.id).waitingForHuman, true);
});

test("task.clear_waiting resets retry budgets and re-arms automatic retry for a transient failed progress task", async (t) => {
  const { service, create, now } = await setup(t);
  const task = await create("Auto retry", "ws-auto", {
    status: "in_progress",
    retryState: { transientRetries: 3, continuationRound: 2, noProgressStreak: 1 },
    executions: [{
      id: "e-old", outcome: "failed", attempt: 1, progress: true,
      errorMessage: "AMBIGUOUS_DELIVERY: dsh-opencode-go/deepseek-v4.1-flash: WebSocket delivery uncertain.",
      errorCategory: "unknown", endedAt: now(),
    }],
  });
  await service.store.mutate("policy", (draft) => {
    draft.settings = { ...(draft.settings ?? {}), progressPolicies: { "ws-auto": "serial" } };
  });
  const requests = [], timers = [];
  const engine = new ExecutionEngine({
    service,
    backend: {
      async start(request) {
        requests.push(request);
        const deferred = Promise.withResolvers();
        return { sessionId: `sess-${requests.length}`, completion: deferred.promise, resolve: deferred.resolve };
      },
    },
    retryPolicy: DEFAULT_RETRY_POLICY,
    now,
    scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  service.executionEngine = engine;

  const out = await service.dispatch("task.clear_waiting", { workspaceId: "ws-auto" });
  assert.equal(out.data.cleared, 1);
  assert.equal(out.data.retried, 1);
  const row = service.snapshot().tasks.find((candidate) => candidate.id === task.id);
  assert.equal(row.waitingForHuman, false);
  assert.equal(row.retryState.transientRetries, 1);
  assert.equal(row.retryState.continuationRound, 0);
  assert.equal(row.retryState.noProgressStreak, 0);
  const last = row.executions[0];
  assert.equal(last.errorCategory, "transient");
  assert.equal(last.retryAction, "retry");
  assert.equal(typeof last.nextRetryAt, "number");
  assert.ok(row.history.some((entry) => entry.kind === "retry_budget_reset"));
  assert.ok(row.history.some((entry) => entry.kind === "retry_scheduled"));
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 0);

  timers[0].fn();
  for (let i = 0; i < 100 && requests.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].task.id, task.id);
  engine.dispose();
});

test("task.clear_waiting requeues serial network failures one at a time in lane order", async (t) => {
  const { service, create, now } = await setup(t);
  const dns = "NETWORK: dsh-opencode-go/deepseek-v4.1-flash: getaddrinfo ENOTFOUND opencode.ai";
  const seedFailed = (id) => ({
    retryState: { transientRetries: 3, networkRetries: 4, continuationRound: 2, noProgressStreak: 1 },
    executions: [{ id, outcome: "failed", attempt: 1, progress: true, errorMessage: dns, errorCategory: "unknown", endedAt: now() }],
  });
  const a = await create("A network", "ws-net", { status: "in_progress", ...seedFailed("e-net-a") });
  const b = await create("B network", "ws-net", { status: "in_progress", ...seedFailed("e-net-b") });
  const c = await create("C network", "ws-net", { status: "in_progress", ...seedFailed("e-net-c") });
  await service.store.mutate("policy", (draft) => {
    draft.settings = { ...(draft.settings ?? {}), progressSort: "title", progressPolicies: { "ws-net": "serial" } };
  });
  const requests = [], timers = [];
  const engine = new ExecutionEngine({
    service,
    backend: {
      async start(request) {
        requests.push(request);
        const deferred = Promise.withResolvers();
        return { sessionId: `sess-${requests.length}`, completion: deferred.promise };
      },
    },
    retryPolicy: DEFAULT_RETRY_POLICY,
    now,
    scheduleTimer: (fn, delay) => { timers.push({ fn, delay }); return () => {}; },
  });
  service.executionEngine = engine;

  const out = await service.dispatch("task.clear_waiting", { workspaceId: "ws-net" });
  assert.equal(out.data.cleared, 3);
  assert.equal(out.data.retried, 3);
  for (const [id, executionId] of [[a.id, "e-net-a"], [b.id, "e-net-b"], [c.id, "e-net-c"]]) {
    const row = service.snapshot().tasks.find((candidate) => candidate.id === id);
    assert.equal(row.waitingForHuman, false);
    const last = row.executions.at(-1);
    assert.equal(last.id, executionId);
    assert.equal(last.errorCategory, "network");
    assert.equal(last.retryAction, "retry");
    assert.equal(typeof last.nextRetryAt, "number");
    assert.equal(row.retryState.transientRetries, 0);
    assert.equal(row.retryState.networkRetries, 1);
    assert.equal(row.retryState.continuationRound, 0);
    assert.equal(row.retryState.noProgressStreak, 0);
  }
  assert.equal(timers.length, 3);
  assert.ok(timers.every((timer) => timer.delay === 0));
  for (const timer of timers) timer.fn();
  for (let i = 0; i < 600; i += 1) {
    const rows = service.snapshot().tasks.filter((row) => row.workspaceId === "ws-net");
    if (rows.every((row) => row.executions.length === 2)
      && rows.find((row) => row.id === a.id).executions.at(-1).outcome === "running") break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  const rows = Object.fromEntries(service.snapshot().tasks
    .filter((row) => row.workspaceId === "ws-net").map((row) => [row.id, row]));
  assert.equal(rows[a.id].executions.length, 2);
  assert.equal(rows[a.id].executions.at(-1).outcome, "running");
  assert.equal(rows[b.id].executions.at(-1).outcome, "queued");
  assert.equal(rows[c.id].executions.at(-1).outcome, "queued");
  assert.equal(requests.length, 1, "only the lane head starts while network recovery is pending");
  assert.equal(requests[0].task.id, a.id);
  engine.dispose();
});

test("task.clear_waiting is user-only and rejects malformed workspace ids", async (t) => {
  const { service } = await setup(t);
  await assert.rejects(
    () => service.dispatch("task.clear_waiting", { workspaceId: "ws-a" }, { actorKind: "agent", sessionId: "s-1" }),
    (error) => error.code === "forbidden" && error.status === 403,
  );
  await assert.rejects(
    () => service.dispatch("task.clear_waiting", { workspaceId: "" }),
    (error) => error.code === "invalid-input" && error.status === 400,
  );
  await assert.rejects(
    () => service.dispatch("task.clear_waiting", { workspaceId: 42 }),
    (error) => error.code === "invalid-input" && error.status === 400,
  );
});
