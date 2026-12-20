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
export declare function gateSettings(settings: unknown): GateSettings;
export declare function gateEnabled(settings: unknown, gate: DependencyGate): boolean;
export declare function prerequisiteSatisfied(prerequisite: TaskV3 | undefined, task: TaskV3, gateOn: DependencyGateOn): boolean;
export declare function dependencyState(tasks: readonly TaskV3[], task: TaskV3, options?: {
    gateOn?: DependencyGateOn;
}): DependencyState[];
export declare function dependencyError(tasks: readonly TaskV3[], task: TaskV3, options?: {
    gateOn?: DependencyGateOn;
}): string | undefined;
/** Evaluate one of the four gates, including independent waitingForHuman. */
export declare function gateBlock(tasks: readonly TaskV3[], task: TaskV3, gate: DependencyGate, settings: unknown): GateBlock;
/** The "待我处理" set: waitingForHuman only; never derived from blocked. */
export declare function waitingForHumanTasks(tasks: readonly TaskV3[]): TaskV3[];
/** Task IDs blocked by an unmet prerequisite (for a dashboard reason view). */
export declare function blockedByDependency(tasks: readonly TaskV3[], settings: unknown): Array<{
    taskId: string;
    waiting: DependencyState[];
}>;
