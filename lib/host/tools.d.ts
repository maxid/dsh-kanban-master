import { type TaskCenterService } from "./task-center.js";
export declare const ERR: {
    readonly notReady: "taskboard_not_ready";
    readonly notFound: "not_found";
    readonly versionConflict: "version_conflict";
    readonly workspaceMismatch: "workspace_mismatch";
    readonly invalidTransition: "invalid_transition";
    readonly dependencyBlocked: "dependency_blocked";
    readonly forbidden: "forbidden";
    readonly requiresAgent: "unauthorized_actor";
    readonly invalidInput: "invalid_input";
};
/** A tool failure whose message begins with a stable, model-readable code. */
export declare class ToolError extends Error {
    readonly code: string;
    constructor(code: string, detail: string);
}
export interface WorkspaceFace {
    resolveByPath(path: string): Promise<{
        id: string;
    } | undefined>;
    get(id: string): {
        id: string;
        path?: string;
        title?: string;
    } | undefined;
    list(): Array<{
        id: string;
        path?: string;
        title?: string;
    }>;
}
export interface ToolRunContext {
    agent?: {
        id: string;
        session?: {
            header?: {
                cwd?: string;
            };
        };
    };
}
export interface ToolContextFace {
    tools: {
        register(tool: {
            name: string;
        }): unknown;
    };
}
export interface ToolDeps {
    service: TaskCenterService;
    /** Optional workspace registry face (a getter lets the host attach it lazily). */
    workspaces?: WorkspaceFace | (() => WorkspaceFace | undefined);
    now?: () => number;
}
/**
 * Register the ten taskboard_* tools on a tools registry face.
 * @returns disposers for unregistering (one per registered tool).
 */
export declare function registerTaskboardTools(ctx: ToolContextFace, deps: ToolDeps, toolPrefix?: string): Array<() => void>;
/** Adapt the DSH workspaceRegistry to the narrow tool face (optional/lazy). */
export declare function workspaceFace(registry: unknown): WorkspaceFace;
