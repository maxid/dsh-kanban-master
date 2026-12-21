/** INT-314 ExecutionGroup planning: serial gates, parallel concurrency limits, pause/cancel/halt. */
import { randomUUID } from "node:crypto";
import type { TaskV3 } from "../shared/task-v3.js";
import { dependencyState } from "../shared/gates.js";

export type GroupPolicy = "serial" | "parallel";
export type GroupGateOn = "in_review" | "done";
export type GroupFailurePolicy = "halt" | "continue";
export interface ExecutionGroup {
  id: string; title: string; policy: GroupPolicy; taskIds: string[];
  /** Set when the group was created for a whole workspace (taskIds snapshot at creation). */
  workspaceId?: string;
  maxConcurrency?: number; gateOn?: GroupGateOn; onFailure: GroupFailurePolicy;
  paused: boolean; createdAt: number; updatedAt: number; cancelledAt?: number;
}
export interface GroupPlanInput {
  groups: ExecutionGroup[]; tasks: TaskV3[];
  globalMaxConcurrency?: number; defaultParallelMax?: number;
  workspaceMaxConcurrency?: number; modelMaxConcurrency?: Record<string, number>;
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
  return Array.isArray(raw) ? raw.filter((group: any) => isRecord(group) && typeof group.id === "string") as ExecutionGroup[] : [];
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
    ...(input.cancelledAt ? { cancelledAt: input.cancelledAt } : {}),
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

function gateReached(task: TaskV3, gateOn: GroupGateOn): boolean {
  if (task.status === "done") return true;
  if (gateOn === "in_review" && task.status === "in_review") return true;
  return task.status === "archived" && (task.completionBasis === "user" || (task as any).archivedFromStatus === "done");
}
function lastOutcome(task: TaskV3): string | undefined { return (task.executions as any[])?.slice().reverse().find(Boolean)?.outcome; }

export function planGroupGroup(input: GroupPlanInput, group: ExecutionGroup): GroupPlan {
  const all = input.tasks; const byId = new Map(all.map((task) => [task.id, task]));
  const gateOn = group.gateOn ?? "in_review"; const globalMax = Math.max(1, input.globalMaxConcurrency ?? 3);
  const groupMax = Math.max(1, group.maxConcurrency ?? input.defaultParallelMax ?? 2);
  const workspaceMax = Math.max(1, input.workspaceMaxConcurrency ?? 1);
  const blocked: Array<{ taskId: string; reason: string }> = [];
  const rows = group.taskIds.map((id) => ({ id, task: byId.get(id) })).filter((row): row is { id: string; task: TaskV3 } => row.task !== undefined);
  const progress = { gateReached: rows.filter((row) => gateReached(row.task, gateOn)).length, total: group.taskIds.length };
  const plan: GroupPlan = { groupId: group.id, policy: group.policy, gateOn, state: "active", progress, dispatch: [], running: [], blocked };
  if (group.cancelledAt !== undefined) { plan.state = "canceled"; return plan; }
  if (rows.length === 0) { plan.state = "empty"; return plan; }
  if (progress.gateReached === rows.length) { plan.state = "done"; return plan; }
  if (group.paused) { plan.state = "paused"; for (const row of rows) if (!gateReached(row.task, gateOn)) blocked.push({ taskId: row.id, reason: "group_paused" }); return plan; }
  const failed = rows.some((row) => { const outcome = lastOutcome(row.task); return outcome === "failed" || outcome === "interrupted"; });
  if (group.onFailure === "halt" && failed) { plan.state = "halted"; for (const row of rows) if (!gateReached(row.task, gateOn)) blocked.push({ taskId: row.id, reason: "group_halted" }); return plan; }
  for (const row of rows) if (lastOutcome(row.task) === "running" || row.task.status === "in_progress") plan.running.push(row.id);

  if (group.policy === "serial") {
    let gateOpen = true;
    for (const row of rows) {
      const task = row.task;
      if (gateReached(task, gateOn)) continue;
      if (!gateOpen) { blocked.push({ taskId: row.id, reason: `previous_not_${gateOn}` }); continue; }
      if (task.waitingForHuman) { blocked.push({ taskId: row.id, reason: "waiting_for_human" }); gateOpen = false; continue; }
      const waiting = dependencyState(all, task, { gateOn }).filter((entry) => !entry.satisfied);
      if (waiting.length > 0) { blocked.push({ taskId: row.id, reason: "dependency_blocked" }); gateOpen = false; continue; }
      if (task.status === "in_progress") { gateOpen = false; continue; }
      if (task.status === "todo") { plan.dispatch.push(row.id); gateOpen = false; continue; }
      blocked.push({ taskId: row.id, reason: `status_${task.status}` }); gateOpen = false;
    }
    return plan;
  }

  const runningGlobal = all.filter((task) => task.status === "in_progress").length;
  let globalSlots = Math.max(0, globalMax - runningGlobal);
  let groupSlots = Math.max(0, groupMax - plan.running.length);
  let slots = Math.min(globalSlots, groupSlots);
  const workspaceRunning = new Map<string, number>();
  for (const task of all) if (task.status === "in_progress") workspaceRunning.set(task.workspaceId, (workspaceRunning.get(task.workspaceId) ?? 0) + 1);
  const modelLimits = input.modelMaxConcurrency ?? {};
  const modelRunning = new Map<string, number>();
  for (const task of all) if (task.status === "in_progress" && task.model) modelRunning.set(task.model.model, (modelRunning.get(task.model.model) ?? 0) + 1);
  for (const row of rows) {
    const task = row.task;
    if (gateReached(task, gateOn) || plan.running.includes(row.id)) continue;
    if (task.waitingForHuman) { blocked.push({ taskId: row.id, reason: "waiting_for_human" }); continue; }
    const waiting = dependencyState(all, task, { gateOn }).filter((entry) => !entry.satisfied);
    if (waiting.length > 0) { blocked.push({ taskId: row.id, reason: "dependency_blocked" }); continue; }
    if (task.status !== "todo") { blocked.push({ taskId: row.id, reason: `status_${task.status}` }); continue; }
    if (slots <= 0) { blocked.push({ taskId: row.id, reason: "concurrency_limit" }); continue; }
    if (task.isolation !== "worktree" && (workspaceRunning.get(task.workspaceId) ?? 0) >= workspaceMax) { blocked.push({ taskId: row.id, reason: "workspace_concurrency_limit" }); continue; }
    const modelKey = task.model?.model; const modelCap = modelKey ? modelLimits[modelKey] : undefined;
    if (modelCap !== undefined && (modelRunning.get(modelKey!) ?? 0) >= modelCap) { blocked.push({ taskId: row.id, reason: "model_concurrency_limit" }); continue; }
    plan.dispatch.push(row.id); slots -= 1;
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
  let remaining = Math.max(0, globalMax - input.tasks.filter((task) => task.status === "in_progress").length);
  const wsRunning = new Map<string, number>();
  const modelRunning = new Map<string, number>();
  for (const task of input.tasks) if (task.status === "in_progress") {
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
