/** INT-314 ExecutionGroup planning: serial gates, parallel concurrency limits, pause/cancel/halt. */
import { createHash, randomUUID } from "node:crypto";
import type { TaskV3 } from "../shared/task-v3.js";
import { prerequisiteSatisfied } from "../shared/gates.js";

export type GroupPolicy = "serial" | "parallel";
export type GroupGateOn = "in_review" | "done";
export type GroupFailurePolicy = "halt" | "continue";
export interface ExecutionGroup {
  id: string; title: string; policy: GroupPolicy; taskIds: string[];
  /** Set when the group was created for a whole workspace (taskIds snapshot at creation). */
  workspaceId?: string;
  maxConcurrency?: number; gateOn?: GroupGateOn; onFailure: GroupFailurePolicy;
  paused: boolean; createdAt: number; updatedAt: number; cancelledAt?: number;
  /** Absent on planning-only groups. A finished run must never reopen when a card returns to todo. */
  startedAt?: number; finishedAt?: number;
  confirmedWork?: Record<string, string>;
}
export interface GroupPlanInput {
  groups: ExecutionGroup[]; tasks: TaskV3[];
  globalMaxConcurrency?: number; defaultParallelMax?: number;
  workspaceMaxConcurrency?: number; modelMaxConcurrency?: Record<string, number>;
  dependencyGateOn?: GroupGateOn;
}
export interface GroupPlan {
  groupId: string; policy: GroupPolicy; gateOn: GroupGateOn; state: "paused" | "canceled" | "halted" | "empty" | "done" | "active";
  progress: { gateReached: number; total: number };
  dispatch: string[]; running: string[];
  blocked: Array<{ taskId: string; reason: string }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export function readExecutionGroups(ledger: any): ExecutionGroup[] {
  const raw = ledger?.settings?.executionGroups;
  return Array.isArray(raw) ? raw.filter((group: any) => isRecord(group) && typeof group.id === "string" && Array.isArray(group.taskIds)) as ExecutionGroup[] : [];
}
export function createGroup(input: Partial<ExecutionGroup> & { title: string; policy: GroupPolicy; taskIds: string[] }, now = Date.now()): ExecutionGroup {
  if (input.policy !== "serial" && input.policy !== "parallel") throw new Error("group policy must be serial | parallel");
  if (!Array.isArray(input.taskIds) || input.taskIds.some((id) => typeof id !== "string" || !id)) throw new Error("taskIds must be strings");
  if (new Set(input.taskIds).size !== input.taskIds.length) throw new Error("taskIds must be unique");
  if (input.maxConcurrency !== undefined && (!Number.isInteger(input.maxConcurrency) || input.maxConcurrency < 1)) throw new Error("maxConcurrency must be a positive integer");
  if (input.gateOn !== undefined && input.gateOn !== "in_review" && input.gateOn !== "done") throw new Error("gateOn must be in_review | done");
  return {
    id: input.id ?? `g_${randomUUID().replaceAll("-", "").slice(0, 12)}`, title: input.title.slice(0, 200),
    policy: input.policy, taskIds: [...input.taskIds], ...(typeof input.workspaceId === "string" && input.workspaceId.length > 0 ? { workspaceId: input.workspaceId } : {}),
    ...(input.maxConcurrency ? { maxConcurrency: input.maxConcurrency } : {}),
    ...(input.gateOn ? { gateOn: input.gateOn } : {}), onFailure: input.onFailure === "continue" ? "continue" : "halt",
    paused: input.paused === true, createdAt: input.createdAt ?? now, updatedAt: now,
    ...(input.cancelledAt !== undefined ? { cancelledAt: input.cancelledAt } : {}),
    ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
    ...(input.finishedAt !== undefined ? { finishedAt: input.finishedAt } : {}),
  };
}
export function updateGroup(groups: ExecutionGroup[], id: string, patch: Partial<Pick<ExecutionGroup, "title" | "taskIds" | "maxConcurrency" | "gateOn" | "onFailure" | "paused" | "cancelledAt">>, now = Date.now()): ExecutionGroup[] {
  return groups.map((group) => group.id === id ? { ...group, ...patch, updatedAt: now } : group);
}
export function cancelGroup(groups: ExecutionGroup[], id: string, now = Date.now()): ExecutionGroup[] {
  return groups.map((group) => group.id === id ? { ...group, paused: true, cancelledAt: now, updatedAt: now } : group);
}
export function removeTaskFromGroups(groups: ExecutionGroup[], taskId: string, now = Date.now()): { groups: ExecutionGroup[]; changed: number } {
  let changed = 0;
  const next = groups.map((group) => {
    if (!group.taskIds.includes(taskId)) return group;
    changed += 1;
    return { ...group, taskIds: group.taskIds.filter((id) => id !== taskId), updatedAt: now };
  });
  return { groups: next, changed };
}

/** Blocking/unblocking may change version without changing what the user agreed to run. */
export function workFingerprint(task: TaskV3): string {
  return createHash("sha256").update(JSON.stringify([
    task.workspaceId, task.workspacePath, task.title, task.description, task.prompt,
    task.acceptanceCriteria, task.checklist, task.blockedBy, task.model, task.permission,
    task.presetId, task.isolation, task.subagent, task.branch, task.execution?.mode,
  ])).digest("hex");
}

function gateReached(task: TaskV3, group: ExecutionGroup): boolean {
  if (task.trashedAt !== undefined || (group.workspaceId !== undefined && task.workspaceId !== group.workspaceId)) return false;
  if (task.status === "done" || (group.gateOn !== "done" && task.status === "in_review")) return true;
  return task.status === "archived" && (task.completionBasis === "user" || task.archivedFromStatus === "done");
}

/** Queued work and pending retries own a slot. Terminal failures can leave a card in_progress. */
function occupiesSlot(task: TaskV3): boolean {
  if (task.executions.some((run) => run?.outcome === "queued" || run?.outcome === "running")
    || typeof task.executions.at(-1)?.nextRetryAt === "number") return true;
  if (task.status !== "in_progress") return false;
  const last = task.executions.at(-1);
  // retry_due clears nextRetryAt one commit before retry/resume enqueues the new attempt.
  return !!task.claimedBy || !last || (last.outcome === "failed" && !!last.retryAction && !task.waitingForHuman);
}

function attempted(task: TaskV3, group: ExecutionGroup): boolean {
  // Later retries/resumes need not carry the original groupId. Keep the first enqueue as the receipt.
  return task.executions.some((run) => run?.groupId === group.id
    || (group.startedAt !== undefined && typeof run?.queuedAt === "number" && run.queuedAt > group.startedAt));
}

export function planGroupGroup(input: GroupPlanInput, group: ExecutionGroup): GroupPlan {
  const all = input.tasks; const byId = new Map(all.map((task) => [task.id, task]));
  const gateOn = group.gateOn ?? "in_review"; const globalMax = Math.max(1, input.globalMaxConcurrency ?? 3);
  const groupMax = Math.max(1, group.maxConcurrency ?? input.defaultParallelMax ?? 2);
  const workspaceMax = Math.max(1, input.workspaceMaxConcurrency ?? 1);
  const blocked: Array<{ taskId: string; reason: string }> = [];
  const rows = group.taskIds.map((id) => byId.get(id)).filter((task) => task !== undefined);
  const reached = new Set(rows.filter((task) => gateReached(task, group)).map((task) => task.id));
  const progress = { gateReached: reached.size, total: group.taskIds.length };
  const plan: GroupPlan = { groupId: group.id, policy: group.policy, gateOn, state: "active", progress, dispatch: [], running: [], blocked };
  if (group.cancelledAt !== undefined) { plan.state = "canceled"; return plan; }
  if (group.finishedAt !== undefined) { plan.state = "done"; return plan; }
  if (rows.length === 0) { plan.state = "empty"; return plan; }
  if (progress.gateReached === progress.total) { plan.state = "done"; return plan; }
  if (group.paused) { plan.state = "paused"; for (const row of rows) if (!reached.has(row.id)) blocked.push({ taskId: row.id, reason: "group_paused" }); return plan; }
  const failed = rows.some((task) => {
    if (group.startedAt !== undefined && (!attempted(task, group) || reached.has(task.id))) return false;
    const last = task.executions.at(-1);
    return last?.outcome === "failed" || last?.outcome === "interrupted" || last?.outcome === "canceled";
  });
  if (group.onFailure === "halt" && failed) { plan.state = "halted"; for (const row of rows) if (!reached.has(row.id)) blocked.push({ taskId: row.id, reason: "group_halted" }); return plan; }
  const running = all.filter(occupiesSlot);
  plan.running = rows.filter(occupiesSlot).map((task) => task.id);
  const serial = group.policy === "serial";
  let slots = Math.min(globalMax - running.length, (serial ? 1 : groupMax) - plan.running.length);
  const workspaceRunning = new Map<string, number>();
  const modelLimits = input.modelMaxConcurrency ?? {};
  const modelRunning = new Map<string, number>();
  for (const task of running) {
    workspaceRunning.set(task.workspaceId, (workspaceRunning.get(task.workspaceId) ?? 0) + 1);
    if (task.model) modelRunning.set(task.model.model, (modelRunning.get(task.model.model) ?? 0) + 1);
  }
  const dependencyGate = input.dependencyGateOn === "done" ? "done" : gateOn;
  let gateOpen = true;
  for (const taskId of group.taskIds) {
    const task = byId.get(taskId);
    if (reached.has(taskId)) continue;
    if (!gateOpen) { blocked.push({ taskId, reason: `previous_not_${gateOn}` }); continue; }
    if (serial) gateOpen = false;
    if (!task || task.trashedAt !== undefined) { blocked.push({ taskId, reason: "task_missing" }); continue; }
    if (group.workspaceId !== undefined && task.workspaceId !== group.workspaceId) { blocked.push({ taskId, reason: "workspace_mismatch" }); continue; }
    if (plan.running.includes(taskId)) continue;
    if (task.waitingForHuman) { blocked.push({ taskId, reason: "waiting_for_human" }); continue; }
    if (task.blocked || task.claimedBy || task.execution?.mode === "scheduled") { blocked.push({ taskId, reason: "task_unavailable" }); continue; }
    if (task.status !== "todo") { blocked.push({ taskId, reason: `status_${task.status}` }); continue; }
    if (group.startedAt !== undefined && attempted(task, group)) { blocked.push({ taskId, reason: "already_dispatched" }); continue; }
    if (group.confirmedWork && group.confirmedWork[taskId] !== workFingerprint(task)) { blocked.push({ taskId, reason: "task_changed" }); continue; }
    if (task.blockedBy?.some((id) => !prerequisiteSatisfied(byId.get(id), task, dependencyGate))) { blocked.push({ taskId, reason: "dependency_blocked" }); continue; }
    if (slots <= 0) { blocked.push({ taskId, reason: "concurrency_limit" }); continue; }
    if (task.isolation !== "worktree" && (workspaceRunning.get(task.workspaceId) ?? 0) >= workspaceMax) { blocked.push({ taskId, reason: "workspace_concurrency_limit" }); continue; }
    const modelKey = task.model?.model; const modelCap = modelKey ? modelLimits[modelKey] : undefined;
    if (modelCap !== undefined && (modelRunning.get(modelKey!) ?? 0) >= modelCap) { blocked.push({ taskId, reason: "model_concurrency_limit" }); continue; }
    plan.dispatch.push(taskId); slots -= 1;
    workspaceRunning.set(task.workspaceId, (workspaceRunning.get(task.workspaceId) ?? 0) + 1);
    if (modelKey) modelRunning.set(modelKey, (modelRunning.get(modelKey) ?? 0) + 1);
  }
  return plan;
}

export function planGroups(input: GroupPlanInput): GroupPlan[] {
  const plans = input.groups.map((group) => planGroupGroup(input, group));
  const byId = new Map(input.tasks.map((task) => [task.id, task]));
  const globalMax = Math.max(1, input.globalMaxConcurrency ?? 3);
  const workspaceMax = Math.max(1, input.workspaceMaxConcurrency ?? 1);
  const modelLimits = input.modelMaxConcurrency ?? {};
  const running = input.tasks.filter(occupiesSlot);
  let remaining = Math.max(0, globalMax - running.length);
  const wsRunning = new Map<string, number>();
  const modelRunning = new Map<string, number>();
  for (const task of running) {
    wsRunning.set(task.workspaceId, (wsRunning.get(task.workspaceId) ?? 0) + 1);
    if (task.model?.model) modelRunning.set(task.model.model, (modelRunning.get(task.model.model) ?? 0) + 1);
  }
  const queues = new Map(plans.map((plan) => [plan.groupId, [...plan.dispatch]]));
  for (const plan of plans) plan.dispatch = [];
  let progressed = true;
  while (remaining > 0 && progressed) {
    progressed = false;
    for (const plan of plans) {
      if (remaining <= 0) break;
      const queue = queues.get(plan.groupId);
      if (queue === undefined || queue.length === 0) continue;
      const task = byId.get(queue[0]);
      if (task === undefined) { plan.blocked.push({ taskId: queue.shift()!, reason: "task_missing" }); progressed = true; continue; }
      if (task.isolation !== "worktree" && (wsRunning.get(task.workspaceId) ?? 0) >= workspaceMax) {
        plan.blocked.push({ taskId: queue.shift()!, reason: "workspace_concurrency_limit" }); progressed = true; continue;
      }
      const modelKey = task.model?.model; const cap = modelKey ? modelLimits[modelKey] : undefined;
      if (cap !== undefined && (modelRunning.get(modelKey!) ?? 0) >= cap) {
        plan.blocked.push({ taskId: queue.shift()!, reason: "model_concurrency_limit" }); progressed = true; continue;
      }
      const id = queue.shift()!;
      plan.dispatch.push(id); remaining -= 1; progressed = true;
      wsRunning.set(task.workspaceId, (wsRunning.get(task.workspaceId) ?? 0) + 1);
      if (modelKey) modelRunning.set(modelKey, (modelRunning.get(modelKey) ?? 0) + 1);
    }
  }
  for (const plan of plans) {
    const queue = queues.get(plan.groupId) ?? [];
    for (const id of queue) plan.blocked.push({ taskId: id, reason: "concurrency_limit" });
  }
  return plans;
}
