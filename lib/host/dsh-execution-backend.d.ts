import type { ExecutionBackend, ExecutionCompletion, ExecutionStartRequest } from "./execution.js";
import { type TaskModelRef } from "../shared/task-v3.js";
export interface DshAgentLike {
    id: string;
    status?: "idle" | "running";
    model?: {
        current?(): TaskModelRef | undefined;
        select?(model: TaskModelRef): void;
    };
    inject?(message: {
        id: string;
        role: "user";
        content: {
            type: "text";
            text: string;
        }[];
        source: {
            kind: "dsh-kanban-master";
        };
    }): void;
    followup(message: {
        id: string;
        role: "user";
        content: {
            type: "text";
            text: string;
        }[];
        source: {
            kind: "user";
        };
    }): void;
    whenIdle(): Promise<void>;
    cancel?(cause: {
        kind: "user";
    }, options?: {
        keepInbox?: boolean;
    }): void;
    session?: {
        readonly seq?: number;
        readonly header?: {
            cwd?: string;
            agentPreset?: string;
        };
        readEvents?(fromSeq?: number): Promise<readonly any[]>;
        snapshotEvents?(fromSeq?: number): readonly any[];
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
    objective?: string;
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
    }): DshGoalViewLike;
    get?(agent: DshAgentLike): DshGoalViewLike | undefined;
    pause?(agent: DshAgentLike, ref: {
        id: string;
        revision: number;
    }): DshGoalViewLike;
    resume?(agent: DshAgentLike, ref: {
        id: string;
        revision: number;
    }): DshGoalViewLike;
    clear?(agent: DshAgentLike, ref: {
        id: string;
        revision: number;
    }): unknown;
    disarm?(agent: DshAgentLike): unknown;
}
export interface DshExecutionBackendOptions {
    agents: DshAgentsLike;
    /** Resolve optional Cordis services from the injecting context at dispatch time. */
    getService?: (name: string) => unknown;
    goals?: DshGoalsLike | (() => DshGoalsLike | undefined);
    goalMaxRounds?: number;
    goalPollMs?: number;
    goalIdleGraceMs?: number;
    newSessionId?: () => string;
    cwdForTask?: (task: ExecutionStartRequest["task"]) => string | undefined;
    /** Apply the permission before dispatch. A rejected policy must not start work. */
    applyPermission?: (sessionId: string, permission: string) => void | Promise<void>;
    attachSession?: (task: ExecutionStartRequest["task"], sessionId: string) => Promise<void>;
    isArchived?: (sessionId: string) => boolean;
}
/** A completed turn is not a completed goal: the driver may still be between rounds. */
export declare function waitForGoalCompletion(agent: DshAgentLike, goals: DshGoalsLike, options?: {
    pollMs?: number;
    idleGraceMs?: number;
    goalId?: string;
    cancelled?: () => boolean;
}): Promise<ExecutionCompletion>;
/** Read the last recorded turn/end into an ExecutionCompletion. */
export declare function completionFromSessionEvents(events: readonly any[]): ExecutionCompletion;
export declare function createDshExecutionBackend(options: DshExecutionBackendOptions): ExecutionBackend & {
    dispose(): Promise<void>;
};
