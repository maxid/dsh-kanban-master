import type { TaskV3 } from "../shared/task-v3.js";
import { type GitFace } from "./git-isolation.js";
import { type PreparedMirror, type MirrorCollected, type MirrorMergeResult } from "./git-mirror.js";
export interface GitIsolationFields {
    branch: string;
    branches: Record<string, string>;
    repos: Array<Record<string, unknown>>;
}
export interface GitIsolationPrepareResult {
    /** Actual working directory for a newly created DSH session. */
    root?: string;
    /** Text appended to the execution prompt when isolation is active. */
    note?: string;
    fields?: GitIsolationFields;
    /** Present when isolation could not be prepared; the run proceeds in place. */
    degraded?: string;
}
export interface GitIsolationCoordinator {
    prepare(task: TaskV3, options: {
        workspacePath: string;
        reuse?: boolean;
    }): Promise<GitIsolationPrepareResult>;
    collect(task: TaskV3, options: {
        workspacePath: string;
    }): Promise<MirrorCollected[] | undefined>;
    merge(task: TaskV3, options: {
        workspacePath: string;
    }): Promise<MirrorMergeResult>;
    cleanup(task: TaskV3, options: {
        workspacePath: string;
    }): Promise<{
        removed: string[];
        order: string[];
    }>;
}
/** Rebuild the mirror description stored on a task by a previous prepare. */
export declare function mirrorFromTask(task: TaskV3, workspacePath: string): PreparedMirror | undefined;
export declare function createGitIsolation(git?: GitFace): GitIsolationCoordinator;
