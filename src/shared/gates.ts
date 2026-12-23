/**
 * INT-303 dependency gates & human-wait rules.
 *
 * Four gates share the same blockedBy evaluation: agent claim (`agent`),
 * a manual start (`manual`), a scheduled start (`scheduled`) and the
 * review-follow-up continuation (`review`). Settings can disable the
 * dependency check globally or per gate. `waitingForHuman` is a separate
 * marker: it blocks automatic gates, but never clears or reads `blocked`.
 */
import type { TaskV3, TaskStatus } from "./task-v3.js";

export type DependencyGate = "agent" | "manual" | "scheduled" | "review";
export type DependencyGateOn = "in_review" | "done";

export interface GateSettings {
  enabled: boolean;
  gates: Record<DependencyGate, boolean>;
  gateOn: DependencyGateOn;
}

export interface DependencyState {
  id: string;
  title: string;
  status: TaskStatus | "missing";
  satisfied: boolean;
}

export interface GateBlock {
  allowed: boolean;
  code?: "dependency_blocked" | "waiting_for_human";
  reason?: string;
  waiting?: DependencyState[];
}

const GATES: DependencyGate[] = ["agent", "manual", "scheduled", "review"];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function gateSettings(settings: unknown): GateSettings {
  const raw = isRecord(settings) ? settings : {};
  const gatesRaw = isRecord(raw.dependencyGates) ? raw.dependencyGates : {};
  const gates = Object.fromEntries(GATES.map((gate) => [gate, gatesRaw[gate] !== false])) as Record<DependencyGate, boolean>;
  return {
    enabled: raw.dependenciesEnabled !== false,
    gates,
    gateOn: raw.dependencyGateOn === "done" ? "done" : "in_review",
  };
}

export function gateEnabled(settings: unknown, gate: DependencyGate): boolean {
  const normalized = gateSettings(settings);
  return normalized.enabled && normalized.gates[gate];
}

function archivedAccepted(task: TaskV3): boolean {
  return task.status === "archived" && (task.completionBasis === "user" || task.archivedFromStatus === "done");
}

export function prerequisiteSatisfied(prerequisite: TaskV3 | undefined, task: TaskV3, gateOn: DependencyGateOn): boolean {
  if (prerequisite === undefined || prerequisite.trashedAt !== undefined || prerequisite.workspaceId !== task.workspaceId) return false;
  if (prerequisite.status === "done") return true;
  if (gateOn === "in_review" && prerequisite.status === "in_review") return true;
  return archivedAccepted(prerequisite);
}

export function dependencyState(
  tasks: readonly TaskV3[], task: TaskV3, options: { gateOn?: DependencyGateOn } = {},
): DependencyState[] {
  if (!task.blockedBy?.length) return [];
  return indexedDependencyState(new Map(tasks.map((candidate) => [candidate.id, candidate])), task, options.gateOn ?? "in_review");
}

function indexedDependencyState(byId: ReadonlyMap<string, TaskV3>, task: TaskV3, gateOn: DependencyGateOn): DependencyState[] {
  return (task.blockedBy ?? []).map((id) => {
    const prerequisite = byId.get(id);
    return {
      id, title: prerequisite?.title ?? id, status: prerequisite?.status ?? "missing",
      satisfied: prerequisiteSatisfied(prerequisite, task, gateOn),
    };
  });
}

export function dependencyError(tasks: readonly TaskV3[], task: TaskV3, options: { gateOn?: DependencyGateOn } = {}): string | undefined {
  const waiting = dependencyState(tasks, task, options).filter((entry) => !entry.satisfied);
  if (waiting.length === 0) return undefined;
  return `dependency_blocked: ${waiting.map((entry) => `${entry.title} (${entry.id}, ${entry.status})`).join(", ")}`;
}

/** Evaluate one of the four gates, including independent waitingForHuman. */
export function gateBlock(
  tasks: readonly TaskV3[], task: TaskV3, gate: DependencyGate, settings: unknown,
): GateBlock {
  const normalized = gateSettings(settings);
  if (task.waitingForHuman === true && gate !== "manual") {
    return { allowed: false, code: "waiting_for_human", reason: `waiting_for_human: ${task.waitingReason || "human action is required"}` };
  }
  if (normalized.enabled && normalized.gates[gate]) {
    const waiting = dependencyState(tasks, task, { gateOn: normalized.gateOn }).filter((entry) => !entry.satisfied);
    if (waiting.length > 0) {
      return {
        allowed: false, code: "dependency_blocked",
        reason: `dependency_blocked: ${waiting.map((entry) => `${entry.title} (${entry.id}, ${entry.status})`).join(", ")}`,
        waiting,
      };
    }
  }
  return { allowed: true };
}

/** The "待我处理" set: waitingForHuman only; never derived from blocked. */
export function waitingForHumanTasks(tasks: readonly TaskV3[]): TaskV3[] {
  return tasks.filter((task) => task.trashedAt === undefined && task.waitingForHuman === true);
}

/** Task IDs blocked by an unmet prerequisite (for a dashboard reason view). */
export function blockedByDependency(tasks: readonly TaskV3[], settings: unknown): Array<{ taskId: string; waiting: DependencyState[] }> {
  const normalized = gateSettings(settings);
  if (!normalized.enabled) return [];
  const candidates: TaskV3[] = [];
  for (const task of tasks) {
    if (!task.blockedBy?.length || task.trashedAt !== undefined) continue;
    if (task.status === "done" || task.status === "canceled" || task.status === "archived") continue;
    const gate = task.execution?.mode === "scheduled" ? "scheduled" : task.status === "in_review" ? "review" : "manual";
    if (!normalized.gates[gate]) continue;
    candidates.push(task);
  }
  if (candidates.length === 0) return [];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const out: Array<{ taskId: string; waiting: DependencyState[] }> = [];
  for (const task of candidates) {
    const waiting = indexedDependencyState(byId, task, normalized.gateOn).filter((entry) => !entry.satisfied);
    if (waiting.length > 0) out.push({ taskId: task.id, waiting });
  }
  return out;
}
