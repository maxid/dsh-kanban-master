import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { applyRetryDecision, classifyError, planRetry, readRetryBudgets, resetRetryBudget } from "../lib/host/retry-policy.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

const task = (overrides = {}) => ({ schemaVersion: 3, id: "t-retry", title: "Retry test", description: "", prompt: "", workspaceId: "ws", status: "in_progress", blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [], version: 1, createdAt: 1, updatedAt: 1, ...overrides });
const noJitter = { random: () => 0.5 };

test("error classifier maps transient/context/infrastructure/config/user/no-progress", () => {
  assert.equal(classifyError("HTTP 429 Too Many Requests"), "transient");
  assert.equal(classifyError("request timed out"), "transient");
  assert.equal(classifyError("stream interrupted"), "transient");
  assert.equal(classifyError("AMBIGUOUS_DELIVERY: WebSocket delivery uncertain. Check this turn before retrying."), "transient");
  assert.equal(classifyError("WebSocket delivery uncertain. Check this turn before retrying."), "transient");
  assert.equal(classifyError("goal disarmed before completion"), "transient");
  assert.equal(classifyError("context_length_exceeded"), "context");
  assert.equal(classifyError("max-tokens stop"), "context");
  assert.equal(classifyError("maxGoalRounds exhausted"), "context");
  assert.equal(classifyError("no progress for 3 turns"), "no_progress");
  assert.equal(classifyError("permission denied: preset corrupt"), "config_permission");
  const missing = planRetry(task(), 'UNKNOWN: agent "id" has no provider/model: set AgentOptions.provider and AgentOptions.model or record a model selection');
  assert.equal(missing.category, "config_permission");
  assert.match(missing.waitingReason, /默认模型.*统一设置/);
  assert.equal(classifyError('NO_ADAPTER: no adapter registered for provider "unknown"'), "config_permission");
  assert.equal(classifyError('MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"'), "config_permission");
  assert.equal(classifyError("user cancelled"), "user_cancel");
  assert.equal(classifyError("host restarted"), "infrastructure");
  assert.equal(classifyError("weird unknown"), "unknown");
});

test("transient backoff is 30s→2m→10m (deterministic center), then waitingForHuman with audit", () => {
  const t = task();
  const d1 = planRetry(t, "429 rate limit", { now: 1000, ...noJitter });
  assert.equal(d1.action, "retry_transient"); assert.equal(d1.delayMs, 30_000); assert.equal(d1.nextRetryAt, 31_000);
  applyRetryDecision(t, d1, 1000, "429 rate limit");
  assert.equal(readRetryBudgets(t).transientRetries, 1);
  const d2 = planRetry(t, "timeout", { now: 2000, ...noJitter });
  assert.equal(d2.delayMs, 120_000); applyRetryDecision(t, d2, 2000, "timeout");
  const d3 = planRetry(t, "stream interrupted", { now: 3000, ...noJitter });
  assert.equal(d3.delayMs, 600_000); applyRetryDecision(t, d3, 3000, "stream interrupted");
  const d4 = planRetry(t, "503 overloaded", { now: 4000, ...noJitter });
  assert.equal(d4.action, "wait_human"); assert.equal(d4.waitingForHuman, true); assert.match(d4.waitingReason, /瞬态重试已用尽/);
  applyRetryDecision(t, d4, 4000, "503 overloaded");
  assert.equal(t.waitingForHuman, true);
  assert.ok(t.history.filter((entry) => entry.kind === "retry_scheduled").length === 3);
  assert.ok(t.history.some((entry) => entry.kind === "retry_exhausted"));
  assert.ok(t.comments.some((comment) => comment.author.kind === "system" && /retry escalated/.test(comment.body)));
  assert.equal(t.history[0].note.includes("retry 1/3"), true);
  resetRetryBudget(t, 5000);
  assert.equal(t.waitingForHuman, false); assert.equal(readRetryBudgets(t).transientRetries, 0);
  assert.ok(t.history.some((entry) => entry.kind === "retry_budget_reset"));
});

test("context/round limits continue up to maxAutoContinuations (5) then wait_human; no-progress also bounded", () => {
  const t = task();
  for (let i = 0; i < 5; i += 1) {
    const d = planRetry(t, "context window exceeded", { now: 1000 + i });
    assert.equal(d.action, "continue"); applyRetryDecision(t, d, 1000 + i);
    assert.equal(readRetryBudgets(t).continuationRound, i + 1);
  }
  const exhausted = planRetry(t, "max-tokens stop", { now: 2000 });
  assert.equal(exhausted.action, "wait_human"); assert.match(exhausted.waitingReason, /5\/5/);
  const np = task();
  for (let i = 0; i < 3; i += 1) { const d = planRetry(np, "no progress", { now: 1 }); assert.equal(d.action, "continue"); applyRetryDecision(np, d, 1); }
  assert.equal(planRetry(np, "no progress", { now: 1 }).action, "wait_human");
});

test("network connectivity failures wait for recovery with capped backoff and never escalate to human", () => {
  const dns = "NETWORK: dsh-opencode-go/deepseek-v4.1-flash: getaddrinfo ENOTFOUND opencode.ai";
  assert.equal(classifyError(dns), "network");
  assert.equal(classifyError("connect ECONNREFUSED 127.0.0.1:443"), "network");
  assert.equal(classifyError("getaddrinfo EAI_AGAIN api.example.com"), "network");
  assert.equal(classifyError("network is unreachable: ENETUNREACH"), "network");
  assert.equal(classifyError("NETWORK: provider: ECONNRESET: socket disconnected"), "transient", "socket resets stay bounded transient retries");
  const t = task({ executions: [{ id: "e-net", outcome: "failed", attempt: 1, progress: true }] });
  const delays = [];
  for (let i = 0; i < 6; i += 1) {
    const decision = planRetry(t, dns, { now: 1000 + i, ...noJitter });
    assert.equal(decision.action, "retry_transient");
    assert.equal(decision.category, "network");
    assert.equal(decision.waitingForHuman, undefined);
    delays.push(decision.delayMs);
    applyRetryDecision(t, decision, 1000 + i, dns);
    assert.equal(t.waitingForHuman, false);
  }
  assert.deepEqual(delays, [30_000, 120_000, 600_000, 600_000, 600_000, 600_000]);
  const budgets = readRetryBudgets(t);
  assert.equal(budgets.networkRetries, 6);
  assert.equal(budgets.transientRetries, 0);
  assert.equal(t.history.filter((entry) => entry.kind === "retry_scheduled").length, 6);
  assert.equal(t.executions[0].errorCategory, "network");
  assert.equal(typeof t.executions[0].nextRetryAt, "number");
  resetRetryBudget(t, 2000);
  assert.equal(readRetryBudgets(t).networkRetries, 0);
});

test("config/permission errors and user cancel never auto-retry; budget persists across a fresh service", async (t) => {
  const config = planRetry(task(), "permission denied 403", {}); assert.equal(config.action, "wait_human"); assert.equal(config.waitingForHuman, true);
  const canceled = planRetry(task(), "user cancelled", {}); assert.deepEqual([canceled.action, canceled.waitingForHuman], ["stop", false]);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-retry-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, "ledger.json");
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: file }) });
  await service.init();
  const created = (await service.dispatch("task.create", { title: "persist retry", status: "todo" })).data;
  await service.store.mutate("seed", (draft) => {
    const row = draft.tasks.find((candidate) => candidate.id === created.id);
    row.status = "in_progress"; row.executions = [{ id: "e-1", outcome: "failed", attempt: 1, errorMessage: "429" }];
    applyRetryDecision(row, planRetry(row, "429", { now: 1000, ...noJitter }), 1000, "429");
  });
  const service2 = new TaskCenterService({ store: new LedgerStore({ filePath: file }) });
  await service2.init();
  const row = service2.snapshot().tasks.find((candidate) => candidate.id === created.id);
  assert.equal(readRetryBudgets(row).transientRetries, 1);
  assert.equal(row.executions[0].nextRetryAt, 31_000);
  assert.equal(row.executions[0].errorCategory, "transient");
  assert.ok(row.history.some((entry) => entry.kind === "retry_scheduled"));
});
