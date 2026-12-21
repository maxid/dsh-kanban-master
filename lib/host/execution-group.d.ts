import type { TaskV3 } from "../shared/task-v3.js";
export type GroupPolicy = "serial" | "parallel";
export type GroupGateOn = "in_review" | "done";
export type GroupFailurePolicy = "halt" | "continue";
export interface ExecutionGroup {
    id: string;
    title: string;
    policy: GroupPolicy;
    taskIds: string[];
    /** Set when the group was created for a whole workspace (taskIds snapshot at creation). */
    workspaceId?: string;
    maxConcurrency?: number;
    gateOn?: GroupGateOn;
    onFailure: GroupFailurePolicy;
    paused: boolean;
    createdAt: number;
    updatedAt: number;
    cancelledAt?: number;
    /** Absent on planning-only groups. A finished run must never reopen when a card returns to todo. */
    startedAt?: number;
    finishedAt?: number;
    confirmedWork?: Record<string, string>;
}
export interface GroupPlanInput {
    groups: ExecutionGroup[];
    tasks: TaskV3[];
    globalMaxConcurrency?: number;
    defaultParallelMax?: number;
    workspaceMaxConcurrency?: number;
    modelMaxConcurrency?: Record<string, number>;
    dependencyGateOn?: GroupGateOn;
}
export interface GroupPlan {
    groupId: string;
    policy: GroupPolicy;
    gateOn: GroupGateOn;
    state: "paused" | "canceled" | "halted" | "empty" | "done" | "active";
    progress: {
        gateReached: number;
        total: number;
    };
    dispatch: string[];
    running: string[];
    blocked: Array<{
        taskId: string;
        reason: string;
    }>;
}
export declare function readExecutionGroups(ledger: any): ExecutionGroup[];
export declare function createGroup(input: Partial<ExecutionGroup> & {
    title: string;
    policy: GroupPolicy;
    taskIds: string[];
}, now?: number): ExecutionGroup;
export declare function updateGroup(groups: ExecutionGroup[], id: string, patch: Partial<Pick<ExecutionGroup, "title" | "taskIds" | "maxConcurrency" | "gateOn" | "onFailure" | "paused" | "cancelledAt">>, now?: number): ExecutionGroup[];
export declare function cancelGroup(groups: ExecutionGroup[], id: string, now?: number): ExecutionGroup[];
export declare function removeTaskFromGroups(groups: ExecutionGroup[], taskId: string, now?: number): {
    groups: ExecutionGroup[];
    changed: number;
};
/** Blocking/unblocking may change version without changing what the user agreed to run. */
export declare function workFingerprint(task: TaskV3): string;
export declare function planGroupGroup(input: GroupPlanInput, group: ExecutionGroup): GroupPlan;
export declare function planGroups(input: GroupPlanInput): GroupPlan[];
