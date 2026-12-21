/**
 * dsh-kanban-master — host entry (M2 Task Center core).
 *
 * Mounts the single v3 ledger store, the owner-only HTTP/SSE Task Center API,
 * the read-only legacy state projections and the stable `taskCenter` service.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { OwnerAdmissionConnection } from "./host/owner-auth.js";
import type { TaskV3 } from "./shared/task-v3.js";
import { type DshAgentsLike } from "./host/dsh-execution-backend.js";
export declare const name = "dsh-kanban-master";
interface HostLogger {
    info?: (message: string) => void;
    warn?: (message: string) => void;
}
interface WebServerRegistration {
    kind: "prefix";
    path: string;
    auth: "required";
    handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => Promise<void> | void;
}
interface WebServerFace {
    register: (options: WebServerRegistration) => (() => void) | void;
}
interface ToolRegistryFace {
    register: (tool: {
        name: string;
    }) => unknown;
}
interface SystemPromptFace {
    section: (options: {
        name: string;
        order: number;
        text: string;
    }) => (() => void) | void;
}
interface InjectContext {
    connection?: OwnerAdmissionConnection;
    webServer?: WebServerFace;
    workspaceRegistry?: unknown;
    tools?: ToolRegistryFace;
    systemPrompt?: SystemPromptFace;
    agents?: DshAgentsLike;
    agentDefaultModel?: {
        currentSelection(): TaskV3["model"];
    };
    effect?: (callback: () => (() => void) | void, label?: string) => unknown;
    get?: (name: string) => unknown;
}
/** Minimal structural host-context face used by the entry. */
interface HostContext {
    logger?: HostLogger;
    effect?: (callback: () => (() => void) | void, label?: string) => unknown;
    inject?: (dependencies: string[], callback: (context: InjectContext) => void) => unknown;
    provide?: (name: string, value: unknown) => unknown;
    get?: (name: string) => unknown;
}
/**
 * Mount the host half.
 * @param ctx - Cordis host context of the mounted bundle.
 */
export declare function apply(ctx: HostContext): void;
export {};
