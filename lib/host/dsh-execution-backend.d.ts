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
export interface DshExecutionBackendOptions {
    agents: DshAgentsLike;
    newSessionId?: () => string;
    cwdForTask?: (task: ExecutionStartRequest["task"]) => string | undefined;
}
/** Read the last recorded turn/end into an ExecutionCompletion. */
export declare function completionFromSessionEvents(events: readonly any[]): ExecutionCompletion;
export declare function createDshExecutionBackend(options: DshExecutionBackendOptions): ExecutionBackend;
