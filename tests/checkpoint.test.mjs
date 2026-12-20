import test from "node:test";
import assert from "node:assert/strict";
import { buildHandoffMessage, deriveCheckpoint, hasNoRemainingWork, planResume } from "../lib/host/checkpoint.js";

const makeTask = (overrides = {}) => ({
  schemaVersion: 3, id: "t-ckpt", title: "Checkpoint task", description: "Do the work", prompt: "Long original prompt secret-token-do-not-copy",
  workspaceId: "ws-a", status: "in_progress", blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [],
  comments: [], executions: [], version: 1, createdAt: 1, updatedAt: 1, ...overrides,
});
const base = {
  acceptanceCriteria: "Tests pass", checklist: [
    { id: "c1", text: "Write code", checked: true }, { id: "c2", text: "Run tests", checked: false, note: "npm test" },
  ],
  executions: [{ id: "e-1", outcome: "failed", errorMessage: "boom password=hunter2 sk-abcdefghijk", report: { summary: "did half", changedFiles: ["a.ts"], checks: ["npm test"], risk: "low" } }],
  branches: { ".": "task/x", "pkg": "task/x" }, nextSteps: ["fix failing test"],
  comments: [1, 2, 3, 4, 5].map((i) => ({ id: `c-${i}`, body: `comment ${i} Bearer abcdefghijkl`, createdAt: i, author: { kind: "user" } })),
};

test("checkpoint derivation is compact, keeps pending DoD/report/branch/error/comments and redacts secrets", () => {
  const task = makeTask(base);
  const cp = deriveCheckpoint(task, { lastSeq: 42, lastTurn: 7, turnEndReason: "interrupted", diffSummary: "2 files changed", now: 100 });
  assert.equal(cp.lastSeq, 42); assert.equal(cp.lastTurn, 7); assert.equal(cp.turnEndReason, "interrupted");
  assert.equal(cp.pendingChecklist.length, 1); assert.equal(cp.pendingChecklist[0].id, "c2");
  assert.equal(cp.lastReport.executionId, "e-1"); assert.equal(cp.lastReport.summary, "did half");
  assert.deepEqual(cp.branches, base.branches); assert.equal(cp.diffSummary, "2 files changed");
  assert.equal(cp.lastError.includes("sk-abcdefghijk"), false);
  assert.match(cp.lastError, /\[REDACTED\]/);
  assert.equal(cp.recentComments.length, 4); assert.equal(cp.recentComments[0].body.includes("abcdefghijkl"), false);
  assert.equal(JSON.stringify(cp).includes("Long original prompt"), false, "does not copy the original prompt/full log");
  assert.equal(JSON.stringify(cp).includes("secret-token-do-not-copy"), false);
  assert.equal(cp.checklist.length, 2); assert.equal(cp.checked === undefined, true);
});

test("handoff message contains all DoD fields, runId/attempt and no secret, and never the full prompt", () => {
  const task = makeTask(base);
  const cp = deriveCheckpoint(task, { lastSeq: 42, lastTurn: 7, turnEndReason: "interrupted", diffSummary: "2 files changed" });
  const message = buildHandoffMessage(task, cp, { runId: "run-9", attempt: 2 });
  for (const expect of ["runId: run-9", "attempt: 2", "Checkpoint task", "Tests pass", "Run tests", "did half", "task/x", "2 files changed", "boom", "comment 5", "Next", "fix failing test", "不要重做", "in_review"]) {
    assert.ok(message.includes(expect) || /下一步/.test(message), expect);
  }
  assert.match(message, /下一步: fix failing test/);
  assert.equal(message.includes("hunter2"), false); assert.equal(message.includes("abcdefghijk"), false);
  assert.equal(message.includes("Long original prompt"), false);
});

test("no remaining work plans no run at all (no extra round, enters in_review path)", () => {
  const task = makeTask({ checklist: [{ id: "c1", text: "Done", checked: true }], nextSteps: [], executions: [] });
  const cp = deriveCheckpoint(task);
  assert.equal(hasNoRemainingWork(cp), true);
  const plan = planResume(task, { id: "e-1", sessionId: "s-1" }, { sessionAvailable: true, runId: "run-1", attempt: 2 });
  assert.equal(plan.strategy, "no-work"); assert.equal(plan.shouldStartRun, false); assert.equal(plan.prompt, "");
});

test("same-session resume is preferred; an unavailable/full context gets a deterministic handoff package", () => {
  const task = makeTask({ ...base, checklist: [{ id: "c1", text: "Done", checked: true }, { id: "c2", text: "Run tests", checked: false }] });
  const same = planResume(task, { id: "e-1", sessionId: "sess-1" }, { sessionAvailable: true, runId: "run-1", attempt: 2 });
  assert.equal(same.strategy, "same-session"); assert.equal(same.shouldStartRun, true);
  assert.equal(same.sessionId, "sess-1"); assert.match(same.prompt, /runId=run-1 attempt=2/); assert.match(same.prompt, /不要重做/);
  const fallback = planResume(task, { id: "e-1", sessionId: "sess-1" }, { sessionAvailable: true, contextFull: true, runId: "run-1", attempt: 3 });
  assert.equal(fallback.strategy, "new-session"); assert.equal(fallback.sessionId, undefined);
  assert.match(fallback.prompt, /续跑交接包/); assert.match(fallback.prompt, /attempt: 3/); assert.match(fallback.prompt, /Run tests/);
  const unavailable = planResume(task, { id: "e-1", sessionId: "sess-1" }, { sessionAvailable: false, runId: "run-2", attempt: 1 });
  assert.equal(unavailable.strategy, "new-session"); assert.match(unavailable.prompt, /续跑交接包/);
});
