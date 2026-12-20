/** INT-312 deterministic checkpoint + resume handoff (derived, not a copy of the session log). */
import type { TaskV3 } from "../shared/task-v3.js";
export interface CheckpointChecklistItem {
    id: string;
    text: string;
    checked: boolean;
    note?: string;
}
export interface CheckpointComment {
    author: string;
    at: number;
    body: string;
}
export interface RunCheckpoint {
    version: 1;
    taskId: string;
    title: string;
    status: string;
    acceptanceCriteria?: string;
    checklist: CheckpointChecklistItem[];
    pendingChecklist: CheckpointChecklistItem[];
    lastSeq?: number;
    lastTurn?: number;
    turnEndReason?: string;
    lastReport?: {
        executionId: string;
        summary?: string;
        changedFiles?: string[];
        checks?: string[];
        risk?: string;
    };
    branches?: Record<string, string>;
    branch?: string;
    diffSummary?: string;
    lastError?: string;
    lastRejectionReason?: string;
    recentComments: CheckpointComment[];
    nextSteps: string[];
    capturedAt: number;
}
export interface CheckpointSource {
    lastSeq?: number;
    lastTurn?: number;
    turnEndReason?: string;
    diffSummary?: string;
    now?: number;
    maxComments?: number;
}
export declare function deriveCheckpoint(task: TaskV3, source?: CheckpointSource): RunCheckpoint;
export declare function hasNoRemainingWork(checkpoint: RunCheckpoint): boolean;
export declare function buildHandoffMessage(task: TaskV3, checkpoint: RunCheckpoint, context: {
    runId: string;
    attempt: number;
}): string;
export type ResumeStrategy = "same-session" | "new-session" | "no-work";
export interface ResumePlan {
    strategy: ResumeStrategy;
    shouldStartRun: boolean;
    prompt: string;
    sessionId?: string;
    checkpoint: RunCheckpoint;
    reason?: string;
}
export declare function planResume(task: TaskV3, previousExecution: {
    id: string;
    sessionId?: string;
} | undefined, options: {
    sessionAvailable: boolean;
    contextFull?: boolean;
    runId: string;
    attempt: number;
    source?: CheckpointSource;
}): ResumePlan;
