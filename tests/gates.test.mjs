import test from "node:test";
import assert from "node:assert/strict";

import {
  blockedByDependency,
  dependencyError,
  dependencyState,
  gateBlock,
  gateEnabled,
  gateSettings,
  waitingForHumanTasks,
} from "../lib/shared/gates.js";
import { claimTask, setWaitingForHuman } from "../lib/shared/task-domain.js";

const makeTask = (id, overrides = {}) => ({
  schemaVersion: 3, id, title: `Task ${id}`, description: "", prompt: "", workspaceId: "ws-a",
  status: "todo", blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [],
  comments: [], executions: [], version: 1, createdAt: 1, updatedAt: 1, ...overrides,
});

test("the four gates share blockedBy evaluation; per-gate/global switches and strict done mode work", () => {
  const prereq = makeTask("p", { status: "todo" });
  const task = makeTask("t", { blockedBy: ["p"] });
  const tasks = [prereq, task];
  for (const gate of ["agent", "manual", "scheduled", "review"]) {
    const blocked = gateBlock(tasks, task, gate, {});
    assert.equal(blocked.allowed, false, gate);
    assert.equal(blocked.code, "dependency_blocked");
    assert.match(blocked.reason, /dependency_blocked: Task p \(p, todo\)/);
  }
  assert.equal(gateEnabled({ dependencyGates: { scheduled: false } }, "scheduled"), false);
  assert.equal(gateEnabled({ dependencyGates: { scheduled: false } }, "agent"), true);
  assert.equal(gateBlock(tasks, task, "agent", { dependencyGates: { agent: false } }).allowed, true);
  assert.equal(gateBlock(tasks, task, "manual", { dependencyGates: { agent: false } }).allowed, false);
  assert.equal(gateBlock(tasks, task, "scheduled", { dependenciesEnabled: false }).allowed, true);
  assert.deepEqual(gateSettings(undefined), { enabled: true, gates: { agent: true, manual: true, scheduled: true, review: true }, gateOn: "in_review" });

  prereq.status = "in_review";
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, true, "in_review satisfies the default gate");
  const strict = { dependencyGateOn: "done" };
  assert.equal(gateBlock(tasks, task, "agent", strict).allowed, false);
  prereq.status = "done";
  assert.equal(gateBlock(tasks, task, "agent", strict).allowed, true);
  assert.equal(dependencyError(tasks, task, { gateOn: "done" }), undefined);
});

test("dependency satisfaction covers in_review/done/archived-accepted; pending/canceled/missing/trashed/cross-project do not", () => {
  const task = makeTask("t", { blockedBy: ["p"] });
  const caseOf = (prerequisite, gateOn) => dependencyState([...prerequisite ? [prerequisite] : [], task], task, { gateOn })[0];
  const p = (overrides) => makeTask("p", overrides);
  assert.equal(caseOf(p({ status: "in_progress" }), "in_review").satisfied, false);
  assert.equal(caseOf(p({ status: "in_review" }), "in_review").satisfied, true);
  assert.equal(caseOf(p({ status: "canceled" }), "in_review").satisfied, false);
  assert.equal(caseOf(p({ status: "archived" }), "in_review").satisfied, false, "unaccepted archive does not satisfy");
  assert.equal(caseOf(p({ status: "archived", completionBasis: "user" }), "in_review").satisfied, true);
  assert.equal(caseOf(p({ status: "done", trashedAt: 1 }), "done").satisfied, false);
  const missing = caseOf(null, "in_review");
  assert.equal(missing.satisfied, false);
  assert.equal(missing.status, "missing");
  assert.equal(caseOf(p({ workspaceId: "ws-b" }), "in_review").satisfied, false);
  assert.equal(caseOf(p({ status: "done" }), "done").satisfied, true);
  assert.equal(caseOf(p({ status: "in_review" }), "done").satisfied, false);
  assert.equal(blockedByDependency([p({ status: "in_review" }), task], {}).length, 0);
  assert.equal(blockedByDependency([p({ status: "todo" }), task], {}).length, 1);
});

test("dashboard dependency blocks follow each task's gate and omit finished tasks", () => {
  const tasks = [
    makeTask("p", { status: "in_review" }),
    makeTask("manual", { blockedBy: ["p"] }),
    makeTask("scheduled", { blockedBy: ["p"], execution: { mode: "scheduled" } }),
    makeTask("review", { blockedBy: ["p"], status: "in_review" }),
    makeTask("closed", { blockedBy: ["p"], status: "done" }),
    makeTask("deleted", { blockedBy: ["p"], trashedAt: 1 }),
  ];
  const ids = (settings) => blockedByDependency(tasks, settings).map((row) => row.taskId);
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ dependencyGateOn: "done" }), ["manual", "scheduled", "review"]);
  assert.deepEqual(ids({ dependencyGateOn: "done", dependencyGates: { manual: false, review: false } }), ["scheduled"]);
  assert.deepEqual(ids({ dependencyGateOn: "done", dependenciesEnabled: false }), []);
});

test("waitingForHuman is independent from blocked; manual gate is allowed, automatic gates block, filter uses only waitingForHuman", () => {
  const task = makeTask("t", { blocked: false });
  setWaitingForHuman(task, true, "waiting for approval", 10);
  task.blocked = false;
  const tasks = [task];
  assert.equal(waitingForHumanTasks(tasks).length, 1);
  assert.equal(gateBlock(tasks, task, "agent", {}).code, "waiting_for_human");
  assert.equal(gateBlock(tasks, task, "scheduled", {}).code, "waiting_for_human");
  assert.equal(gateBlock(tasks, task, "review", {}).code, "waiting_for_human");
  assert.equal(gateBlock(tasks, task, "manual", {}).allowed, true);
  task.blocked = true;
  setWaitingForHuman(task, false, undefined, 11);
  assert.equal(task.blocked, true, "clearing waiting must not clear blocked");
  assert.equal(waitingForHumanTasks(tasks).length, 0);
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, true, "blocked marker alone is not a dependency gate");
  task.blocked = false;
  task.waitingForHuman = true; task.waitingReason = "human needed";
  assert.equal(waitingForHumanTasks(tasks).length, 1);
  assert.equal(task.blocked, false, "setting waiting must not set blocked");
});

test("dependencies gate values change with prerequisite transitions; cross-project claim remains rejected", () => {
  const prereq = makeTask("p", { status: "done" });
  const task = makeTask("t", { blockedBy: ["p"] });
  const tasks = [prereq, task];
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, true);
  prereq.status = "in_progress";
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, false, "reopening a prerequisite blocks dependants again");
  prereq.status = "in_review";
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, true);
  prereq.status = "canceled";
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, false);
  prereq.status = "archived";
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, false);
  prereq.status = "archived"; prereq.completionBasis = "user";
  assert.equal(gateBlock(tasks, task, "agent", {}).allowed, true);

  const claimant = makeTask("claim", { workspaceId: "ws-a" });
  assert.throws(() => claimTask(claimant, { workspaceId: "ws-b", sessionId: "s-1" }), /claim-cross-workspace|own workspace/);
  assert.equal(claimant.status, "todo", "a rejected cross-project claim must not mutate the task");
  const claimed = claimTask(claimant, { workspaceId: "ws-a", sessionId: "s-1" });
  assert.equal(claimed.status, "in_progress");
  assert.equal(claimed.claimedBy, "s-1");
});
