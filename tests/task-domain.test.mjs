import test from "node:test";
import assert from "node:assert/strict";

import {
  TaskDomainError,
  applyAgentProposal,
  assertStatusTransition,
  claimTask,
  isFieldLocked,
  preserveLockedFields,
  priorityFromUrgency,
  setWaitingForHuman,
  statusFromSuperKanban,
  transitionTask,
  validateBlockedBy,
} from "../lib/shared/task-domain.js";
import { isBlockedFromSuperKanban } from "../lib/shared/task-v3.js";

const makeTask = (overrides = {}) => ({
  schemaVersion: 3,
  id: "t-1",
  title: "Task one",
  description: "",
  prompt: "",
  workspaceId: "ws-a",
  status: "todo",
  blocked: false,
  priority: "P2",
  tags: [],
  origin: "manual",
  lockedFields: [],
  comments: [],
  executions: [],
  version: 1,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const rejectsCode = (code) => (error) => error instanceof TaskDomainError && error.code === code;

test("state machine rejects illegal moves and agent→done, while humans may accept", () => {
  const task = makeTask({ status: "todo" });
  assert.equal(transitionTask(task, "in_progress", "agent", 10), true);
  assert.equal(task.status, "in_progress");
  assert.equal(task.version, 2);
  assert.throws(() => assertStatusTransition("todo", "done", "user"), rejectsCode("invalid-transition"));
  assert.throws(() => transitionTask(task, "done", "agent"), rejectsCode("human-only-done"));
  assert.equal(task.status, "in_progress");
  assert.equal(transitionTask(task, "in_review", "agent"), true);
  assert.equal(transitionTask(task, "done", "user", 20), true);
  assert.equal(task.status, "done");
  assert.equal(task.completionBasis, "user");
  assert.throws(() => transitionTask(task, "in_progress", "agent"), rejectsCode("invalid-transition"));
});

test("claim is limited to todo tasks in the caller's workspace and cannot take another claim", () => {
  const task = makeTask();
  assert.throws(() => claimTask(task, { workspaceId: "ws-b", sessionId: "s-1" }), rejectsCode("claim-cross-workspace"));
  assert.equal(task.status, "todo");
  const claimed = claimTask(task, { workspaceId: "ws-a", sessionId: "s-1", now: 5 });
  assert.equal(claimed.status, "in_progress");
  assert.equal(claimed.claimedBy, "s-1");
  assert.equal(claimed.claimedAt, 5);
  assert.equal(claimed.version, 2);
  const held = makeTask({ id: "t-2", claimedBy: "s-other" });
  assert.throws(() => claimTask(held, { workspaceId: "ws-a", sessionId: "s-1" }), rejectsCode("claim-held"));
  assert.throws(() => claimTask(claimed, { workspaceId: "ws-a", sessionId: "s-1" }), rejectsCode("claim-invalid-status"));
});

test("blockedBy validation rejects self, duplicates, missing, cross-workspace and cycles", () => {
  const ledger = { tasks: [
    makeTask({ id: "t-1" }),
    makeTask({ id: "t-2" }),
    makeTask({ id: "t-3", workspaceId: "ws-b" }),
  ] };
  assert.deepEqual(validateBlockedBy(ledger, "t-1", ["t-2"]), ["t-2"]);
  assert.throws(() => validateBlockedBy(ledger, "t-1", ["t-1"]), rejectsCode("blocker-self"));
  assert.throws(() => validateBlockedBy(ledger, "t-1", ["t-2", "t-2"]), rejectsCode("blocker-duplicate"));
  assert.throws(() => validateBlockedBy(ledger, "t-1", ["nope"]), rejectsCode("blocker-missing"));
  assert.throws(() => validateBlockedBy(ledger, "t-1", ["t-3"]), rejectsCode("blocker-cross-workspace"));
  ledger.tasks[1].blockedBy = ["t-1"];
  assert.throws(() => validateBlockedBy(ledger, "t-1", ["t-2"]), rejectsCode("blocker-cycle"));
});

test("waitingForHuman and blocked are independent markers", () => {
  const task = makeTask({ blocked: true });
  setWaitingForHuman(task, true, "need approval", 9);
  assert.equal(task.blocked, true);
  assert.equal(task.waitingForHuman, true);
  assert.equal(task.waitingReason, "need approval");
  setWaitingForHuman(task, false, undefined, 10);
  assert.equal(task.blocked, true);
  assert.equal(task.waitingForHuman, false);
  assert.equal(task.waitingReason, undefined);
  assert.equal(task.blocked, true);
});

test("agent proposals never set done, become in_review with a reason, and skip locked fields", () => {
  const task = makeTask({ status: "in_progress", lockedFields: ["progress"] });
  const result = applyAgentProposal(task, { title: "New title", progress: 90, status: "done" }, { now: 30 });
  assert.equal(result.downgradedDone, true);
  assert.deepEqual(result.skippedLocked, ["progress"]);
  assert.equal(result.task.title, "New title");
  assert.equal(result.task.progress, undefined);
  assert.equal(result.task.status, "in_review");
  assert.equal(result.task.completionBasis, "ai-suggestion");
  assert.equal(result.task.review.requiresHuman, true);
  assert.equal(result.task.review.proposedStatus, "done");
  assert.equal(result.task.version, task.version + 1);
  assert.equal(task.status, "in_progress", "input task is not mutated in place");
  assert.equal(applyAgentProposal(myTask("in_progress"), { status: "done" }).task.status, "in_review");

  const locked = makeTask({ status: "in_progress", lockedFields: ["status"] });
  const lockedResult = applyAgentProposal(locked, { status: "done" });
  assert.deepEqual(lockedResult.skippedLocked, ["status"]);
  assert.equal(lockedResult.downgradedDone, false);
  assert.equal(lockedResult.task.status, "in_progress");
  assert.equal(lockedResult.task.version, locked.version);
  assert.equal(isFieldLocked(locked, "status"), true);

  const human = applyAgentProposal(myTask("in_review"), { status: "done" }, { actor: "user", now: 40 });
  assert.equal(human.task.status, "done");
  assert.equal(human.downgradedDone, false);
});

function myTask(status) {
  return makeTask({ status });
}

test("locked fields are preserved after a candidate merge and old mappings still work", () => {
  const before = makeTask({ lockedFields: ["progress", "status"], progress: 20, status: "in_progress" });
  const candidate = makeTask({ progress: 99, status: "done", title: "Candidate" });
  const kept = preserveLockedFields(before, candidate);
  assert.equal(kept.progress, 20);
  assert.equal(kept.status, "in_progress");
  assert.equal(kept.title, "Candidate");

  assert.equal(priorityFromUrgency("urgent"), "P0");
  assert.equal(priorityFromUrgency("normal"), "P1");
  assert.equal(priorityFromUrgency("relaxed"), "P3");
  assert.equal(priorityFromUrgency("unknown"), "P2");
  assert.equal(statusFromSuperKanban("done", { completionBasis: "user" }), "done");
  assert.equal(statusFromSuperKanban("done", { completionBasis: "ai" }), "in_review");
  assert.equal(statusFromSuperKanban("blocked"), "in_progress");
  assert.equal(isBlockedFromSuperKanban("blocked"), true);
  assert.equal(statusFromSuperKanban("backlog", { archived: true }), "archived");
});
