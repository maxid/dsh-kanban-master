import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { cancelGroup, createGroup, planGroups, readExecutionGroups, removeTaskFromGroups, updateGroup } from "../lib/host/execution-group.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

const task = (id, overrides = {}) => ({ schemaVersion: 3, id, title: id, description: "", prompt: "", workspaceId: "ws", status: "todo", blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [], version: 1, createdAt: 1, updatedAt: 1, isolation: "worktree", ...overrides });
const group = (overrides = {}) => ({ id: "g1", title: "Group", policy: "serial", taskIds: ["a"], onFailure: "halt", paused: false, createdAt: 1, updatedAt: 1, ...overrides });

test("serial group dispatches only the first pending task, then advances at in_review and (strict mode) only at done", () => {
  const a = task("a"), b = task("b");
  const g = group({ taskIds: ["a", "b"], gateOn: "in_review" });
  let p = planGroups({ groups: [g], tasks: [a, b] })[0];
  assert.deepEqual(p.dispatch, ["a"]); assert.equal(p.blocked.find((x) => x.taskId === "b").reason, "previous_not_in_review");
  a.status = "in_review";
  p = planGroups({ groups: [g], tasks: [a, b] })[0];
  assert.deepEqual(p.dispatch, ["b"]);
  a.status = "in_progress"; b.status = "todo";
  const strict = group({ taskIds: ["a", "b"], gateOn: "done" });
  p = planGroups({ groups: [strict], tasks: [a, b] })[0];
  assert.deepEqual(p.dispatch, []); assert.equal(p.blocked.find((x) => x.taskId === "b").reason, "previous_not_done");
  a.status = "in_review"; p = planGroups({ groups: [strict], tasks: [a, b] })[0]; assert.deepEqual(p.dispatch, []);
  a.status = "done"; p = planGroups({ groups: [strict], tasks: [a, b] })[0]; assert.deepEqual(p.dispatch, ["b"]);
});

test("parallel group never exceeds min(group limit, global limit); unisolated workspace cap blocks excess", () => {
  const ts = ["p1", "p2", "p3", "p4"].map((id) => task(id));
  const g = group({ policy: "parallel", taskIds: ts.map((t) => t.id), maxConcurrency: 2 });
  let p = planGroups({ groups: [g], tasks: ts, globalMaxConcurrency: 3 })[0];
  assert.equal(p.dispatch.length, 2); assert.deepEqual(p.dispatch, ["p1", "p2"]);
  const running = task("r1", { status: "in_progress" });
  const gWithRunning = group({ policy: "parallel", taskIds: ["r1", ...ts.map((t) => t.id)], maxConcurrency: 2 });
  p = planGroups({ groups: [gWithRunning], tasks: [...ts, running], globalMaxConcurrency: 3 })[0];
  assert.equal(p.dispatch.length, 1); // group 2-1, global 3-1
  p = planGroups({ groups: [gWithRunning], tasks: [...ts, running], globalMaxConcurrency: 1 })[0];
  assert.equal(p.dispatch.length, 0);
  const sameWs = [task("u1", { isolation: "none", status: "in_progress" }), task("u2", { isolation: "none" }), task("u3", { isolation: "none", workspaceId: "ws2" })];
  const gu = group({ policy: "parallel", taskIds: ["u1", "u2", "u3"], maxConcurrency: 5 });
  p = planGroups({ groups: [gu], tasks: sameWs, globalMaxConcurrency: 5, workspaceMaxConcurrency: 1 })[0];
  assert.equal(p.dispatch.includes("u3"), true); assert.equal(p.dispatch.includes("u2"), false);
  assert.equal(p.blocked.find((x) => x.taskId === "u2").reason, "workspace_concurrency_limit");
});

test("halt blocks, continue proceeds; pause/cancel/removal keep group state consistent", () => {
  const ts = [task("a"), task("b"), task("c")];
  const failed = task("a", { status: "in_progress", executions: [{ id: "e", outcome: "failed" }] });
  const gh = group({ policy: "parallel", taskIds: ["a", "b", "c"] });
  let p = planGroups({ groups: [gh], tasks: [failed, ts[1], ts[2]] })[0];
  assert.equal(p.state, "halted"); assert.equal(p.dispatch.length, 0);
  const gc = { ...gh, onFailure: "continue" };
  p = planGroups({ groups: [gc], tasks: [failed, ts[1], ts[2]] })[0];
  assert.equal(p.state, "active"); assert.ok(p.dispatch.length >= 1);
  const paused = { ...gh, paused: true };
  p = planGroups({ groups: [paused], tasks: [failed, ts[1], ts[2]] })[0]; assert.equal(p.state, "paused"); assert.equal(p.dispatch.length, 0);
  const canceled = cancelGroup([gh], "g1", 50)[0];
  p = planGroups({ groups: [canceled], tasks: [failed, ts[1], ts[2]] })[0]; assert.equal(p.state, "canceled");
  const removed = removeTaskFromGroups([gh], "b", 60);
  assert.equal(removed.changed, 1); assert.deepEqual(removed.groups[0].taskIds, ["a", "c"]);
  assert.equal(updateGroup([gh], "g1", { paused: true }, 70)[0].paused, true);
  assert.throws(() => createGroup({ title: "Bad", policy: "serial", taskIds: ["a", "a"] }), /unique/);
});

test("blockedBy gates are respected with group gateOn, and groups survive a service restart", async (t) => {
  const a = task("a", { status: "in_review" }), b = task("b", { blockedBy: ["a"] });
  const g = group({ policy: "parallel", taskIds: ["a", "b"], gateOn: "in_review" });
  let p = planGroups({ groups: [g], tasks: [a, b] })[0];
  assert.deepEqual(p.dispatch, ["b"]);
  a.status = "in_progress"; p = planGroups({ groups: [g], tasks: [a, b] })[0];
  assert.equal(p.dispatch.includes("b"), false); assert.equal(p.blocked.find((x) => x.taskId === "b").reason, "dependency_blocked");

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-group-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "ledger.json");
  const s1 = new TaskCenterService({ store: new LedgerStore({ filePath: file }) }); await s1.init();
  await s1.store.mutate("seed groups", (draft) => { draft.settings = { ...(draft.settings ?? {}), executionGroups: [group({ taskIds: ["a", "b"], paused: true })] }; });
  const s2 = new TaskCenterService({ store: new LedgerStore({ filePath: file }) }); await s2.init();
  const restored = readExecutionGroups(s2.snapshot());
  assert.equal(restored.length, 1); assert.equal(restored[0].paused, true); assert.deepEqual(restored[0].taskIds, ["a", "b"]);
});

test("planGroups round-robins global slots across groups and enforces cross-group workspace caps", () => {
  const g1 = group({ id: "g1", policy: "parallel", taskIds: ["a1", "a2"], maxConcurrency: 2 });
  const g2 = group({ id: "g2", policy: "parallel", taskIds: ["b1", "b2"], maxConcurrency: 2 });
  const tasks = ["a1", "a2", "b1", "b2"].map((id) => task(id));
  let plans = planGroups({ groups: [g1, g2], tasks, globalMaxConcurrency: 3 });
  assert.equal(plans.reduce((n, plan) => n + plan.dispatch.length, 0), 3, "global cap respected across groups");
  assert.equal(plans[0].dispatch.length, 2); assert.equal(plans[1].dispatch.length, 1, "round-robin gives each group a slot first");
  assert.equal(plans[1].blocked.some((entry) => entry.reason === "concurrency_limit"), true);

  const w1 = group({ id: "w1", policy: "parallel", taskIds: ["x1"], maxConcurrency: 2 });
  const w2 = group({ id: "w2", policy: "parallel", taskIds: ["x2"], maxConcurrency: 2 });
  const wtasks = [task("x1", { isolation: "none" }), task("x2", { isolation: "none" })];
  plans = planGroups({ groups: [w1, w2], tasks: wtasks, globalMaxConcurrency: 3, workspaceMaxConcurrency: 1 });
  assert.equal(plans.reduce((n, plan) => n + plan.dispatch.length, 0), 1, "same workspace unisolated cap shared by groups");
  assert.equal(plans[1].blocked.some((entry) => entry.reason === "workspace_concurrency_limit"), true);

  const m1 = group({ id: "m1", policy: "parallel", taskIds: ["y1"], maxConcurrency: 2 });
  const m2 = group({ id: "m2", policy: "parallel", taskIds: ["y2"], maxConcurrency: 2 });
  const mtasks = [task("y1", { model: { provider: "x", model: "same" } }), task("y2", { model: { provider: "x", model: "same" } })];
  plans = planGroups({ groups: [m1, m2], tasks: mtasks, globalMaxConcurrency: 3, modelMaxConcurrency: { same: 1 } });
  assert.equal(plans.reduce((n, plan) => n + plan.dispatch.length, 0), 1);
  assert.equal(plans[1].blocked.some((entry) => entry.reason === "model_concurrency_limit"), true);
});
