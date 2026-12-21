import type { ExecutionBackend, ExecutionCompletion, ExecutionStartRequest } from "./execution.js";
export interface DshAgentLike {
    id: string;
    followup(message: any): void;
    whenIdle(): Promise<void>;
    cancel?(cause: any, options?: any): void;
    session?: {
        snapshotEvents(fromSeq?: any, toSeqExclusive?: any): readonly any[];
    };
}
export interface DshAgentHandleLike {
    agent: DshAgentLike;
    dispose?: () => Promise<void>;
}
export interface DshAgentsLike {
    create(options: any): Promise<DshAgentHandleLike>;
    resume(options: any): Promise<DshAgentHandleLike>;
    get(id: string): DshAgentLike | undefined;
    list?(): DshAgentLike[];
}
export interface DshGoalViewLike {
    id?: string;
    revision?: number;
    phase?: "active" | "paused" | "blocked" | "complete" | string;
    activation?: "armed" | "disarmed";
    roundsStarted?: number;
    maxGoalRounds?: number;
    blockedReason?: {
        code?: string;
        message?: string;
    };
}
export interface DshGoalsLike {
    create(agent: DshAgentLike, request: {
        objective: string;
        maxGoalRounds?: number;
    }): unknown;
    get?(agent: DshAgentLike): DshGoalViewLike | undefined;
    clear?(agent: DshAgentLike, ref: {
        id: string;
        revision: number;
    }): unknown;
}
export interface DshExecutionBackendOptions {
    agents: DshAgentsLike;
    goals?: DshGoalsLike | (() => DshGoalsLike | undefined);
    goalMaxRounds?: number;
    goalPollMs?: number;
    goalIdleGraceMs?: number;
    newSessionId?: () => string;
    cwdForTask?: (task: ExecutionStartRequest["task"]) => string | undefined;
    /** Best-effort hook: apply the task's execution permission to the created/resumed session. */
    applyPermission?: (sessionId: string, permission: string) => void;
}
/**
 * Wait for a goal-armed session to finish. The goal-round driver queues the
 * next autonomous round when the agent is idle; keep waiting until the goal is
 * terminal (or no longer armed). Returns undefined when the caller should fall
 * back to the ordinary turn/end classification.
 */
export declare function waitForGoalCompletion(agent: DshAgentLike, goals: DshGoalsLike, options?: {
    pollMs?: number;
    idleGraceMs?: number;
}): Promise<ExecutionCompletion | undefined>;
/** Read the last recorded turn/end into an ExecutionCompletion. */
export declare function completionFromSessionEvents(events: readonly any[]): ExecutionCompletion;
export declare function createDshExecutionBackend(options: DshExecutionBackendOptions): ExecutionBackend;
