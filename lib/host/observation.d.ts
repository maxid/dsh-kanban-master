import type { TaskCenterService } from "./task-center.js";
export interface ObservedUserMessage {
    text: string;
    seq: number;
    time: number;
}
export interface ObservedTodo {
    text: string;
    done: boolean;
}
export interface ObservedSession {
    id: string;
    source: "v4" | "sqlite";
    file?: string;
    sigKey: string;
    lastSeq: number;
    lastActivityAt: number;
    title?: string;
    cwd?: string;
    workspaceId: string;
    userMessages: ObservedUserMessage[];
    todos: ObservedTodo[];
    eventCount: number;
}
export interface ObservationProposal {
    title?: string;
    description?: string;
    goal?: Record<string, unknown>;
    progress?: number | null;
    keyFacts?: Array<Record<string, unknown>>;
    nextSteps?: string[];
    artifacts?: Array<Record<string, unknown>>;
    issues?: Array<Record<string, unknown>>;
    evidence?: Array<Record<string, unknown>>;
    subtasks?: Array<Record<string, unknown>>;
    attention?: string | null;
    review?: Record<string, unknown> | null;
}
export interface ObservationScanOptions {
    dshHome: string;
    workspaceId?: string;
    mode?: "incremental" | "full";
    signal?: AbortSignal;
    aiEnabled?: boolean | (() => boolean);
    maxAiCalls?: number | (() => number);
    llm?: (session: ObservedSession, signal?: AbortSignal) => Promise<ObservationProposal | undefined | null> | ObservationProposal | undefined | null;
    now?: () => number;
}
export interface ObservationScanReport {
    workspaceId?: string;
    state: "done" | "cancelled" | "error";
    mode: "incremental" | "full";
    total: number;
    processed: number;
    created: number;
    updated: number;
    skipped: number;
    aiCalls: number;
    aiFallbacks: number;
    aiBudgetSkipped: number;
    recovered: boolean;
    errors: string[];
}
export declare const redactSecrets: (text: string) => string;
/** Discover both formats without consulting the ledger's incremental cache. */
export declare function discoverSessionSources(dshHome: string): {
    sessions: ObservedSession[];
    issues: string[];
};
/** Legacy dsh-taskboard execution sessions are not auto-created (INT-101 rule). */
export declare function readLegacyTaskboardExecutionSessions(dshHome: string): Set<string>;
export declare function rulesProposal(session: ObservedSession): ObservationProposal | undefined;
export declare function runObservationScan(service: TaskCenterService, options: ObservationScanOptions): Promise<ObservationScanReport>;
/** Read the latest observation/scan state from the ledger (no writes). */
export declare function observationState(service: TaskCenterService): Record<string, unknown> | undefined;
export interface ObservationRunner {
    start(mode?: "incremental" | "full", workspaceId?: string): Promise<ObservationScanReport>;
    cancel(): boolean;
    readonly running: boolean;
}
/** Wire the scanner to a TaskCenterService; one scan at a time, cancel via AbortSignal. */
export declare function createObservationRunner(service: TaskCenterService, options: Omit<ObservationScanOptions, "mode" | "signal">): ObservationRunner;
