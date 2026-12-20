// INT-315 deterministic fault-injection drill (pure policy + lease/reconcile fixtures; no real DSH host).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { applyRetryDecision, classifyError, planRetry, readRetryBudgets, DEFAULT_RETRY_POLICY } from "../lib/host/retry-policy.js";
import { RunSupervisor } from "../lib/host/run-supervisor.js";
import { LedgerStore } from "../lib/host/ledger-store.js";
import { TaskCenterService } from "../lib/host/task-center.js";

const mkTask = (id = "t-drill") => ({ schemaVersion: 3, id, title: "Drill", description: "", prompt: "", workspaceId: "ws", status: "in_progress", blocked: false, priority: "P2", tags: [], origin: "manual", lockedFields: [], comments: [], executions: [{ id: "e-1", outcome: "failed", attempt: 1 }], version: 1, createdAt: 1, updatedAt: 1 });
const retryDrill = (error) => {
  const t = mkTask(); const actions = []; let terminal = "unknown"; let now = 0;
  for (let i = 0; i < 30; i += 1) {
    const d = planRetry(t, error, { now, random: () => 0.5 }); actions.push(d.action);
    if (d.action === "retry_transient" || d.action === "continue") { applyRetryDecision(t, d, now, error); now = d.nextRetryAt ?? now + 1; continue; }
    terminal = d.action; applyRetryDecision(t, d, now, error); break;
  }
  const budgets = readRetryBudgets(t);
  return { category: classifyError(error), terminal, actions, retryCount: actions.filter((a) => a === "retry_transient").length, continuationCount: actions.filter((a) => a === "continue").length, waitingForHuman: t.waitingForHuman === true, budgets };
};
const retryCases = [
  ["429", "HTTP 429 too many requests"], ["timeout", "request timed out"], ["stream", "stream interrupted"],
  ["empty-response", "empty response"], ["5xx", "503 service unavailable"], ["context-overflow", "context window exceeded"],
  ["max-tokens", "max-tokens stop"], ["goal-rounds", "maxGoalRounds exhausted"], ["no-progress", "no progress"],
  ["config", "permission denied 403"], ["user-cancel", "user cancelled"],
].map(([name, error]) => ({ name, ...retryDrill(error) }));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "kanban-drill-"));
try {
  const file = path.join(home, "ledger.json");
  const service = new TaskCenterService({ store: new LedgerStore({ filePath: file }) });
  await service.init();
  const created = (await service.dispatch("task.create", { title: "drill", status: "todo" })).data;
  await service.store.mutate("seed-running", (draft) => {
    const row = draft.tasks.find((x) => x.id === created.id);
    row.status = "in_progress"; row.claimedBy = "sess-x"; row.claimedAt = 1;
    row.executions = [{ id: "e-run", outcome: "running", attempt: 1, sessionId: "sess-x", lease: { id: "l", ownerInstance: "dead-host", acquiredAt: 1, heartbeatAt: 1, expiresAt: 50, generation: 1 } }];
  });
  const supervisor = new RunSupervisor({ service, ownerInstance: "new-host", now: () => 100, backend: { isAlive: () => false } });
  const before = service.snapshot().tasks.length;
  const t0 = performance.now();
  const report = await supervisor.reconcile();
  const recoveryMs = Number((performance.now() - t0).toFixed(2));
  const task = service.snapshot().tasks.find((x) => x.id === created.id);
  const after = service.snapshot().tasks.length;
  const leaseRecovery = { interrupted: report.interrupted.length, outcome: task.executions.find((x) => x.id === "e-run").outcome, tasksBefore: before, tasksAfter: after, taskLost: before !== after, waitingForHuman: task.waitingForHuman === true, audit: task.history.some((h) => h.kind === "run_interrupted"), recoveryMs, humanInterventions: 1 };
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), environment: "deterministic fixture; NOT real DSH host", defaults: DEFAULT_RETRY_POLICY, retryCases, leaseRecovery }, null, 2));
} finally { fs.rmSync(home, { recursive: true, force: true }); }
