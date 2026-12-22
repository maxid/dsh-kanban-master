/**
 * INT-204 HTTP/SSE adapter for the Task Center.
 *
 * All three prefixes go through the same owner-only admission before any
 * routing or JSON parsing. The new API lives at /kanban-master/api; the old
 * /super-kanban/api and /dsh-taskboard state routes are read-only projections.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { type OwnerAdmissionConnection } from "./owner-auth.js";
import { TaskCenterService } from "./task-center.js";
export declare const TASK_CENTER_API_PREFIX = "/kanban-master/api";
export declare const SUPER_KANBAN_COMPAT_PREFIX = "/super-kanban/api";
export declare const TASKBOARD_COMPAT_PREFIX = "/dsh-taskboard";
export declare const TASK_CENTER_PREFIXES: readonly ["/kanban-master/api", "/super-kanban/api", "/dsh-taskboard"];
export interface TaskCenterRoute {
    prefix: string;
    handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => Promise<void>;
}
export declare function sendJson(res: ServerResponse, status: number, body: unknown): void;
export interface TaskCenterWorkspaceRow {
    id: string;
    path?: string;
    title?: string;
}
export type TaskCenterWorkspaceSource = () => readonly TaskCenterWorkspaceRow[] | undefined;
export declare function createTaskCenterRoutes(options: {
    service: TaskCenterService;
    connection?: OwnerAdmissionConnection | null;
    workspaces?: TaskCenterWorkspaceSource;
    /** Default true for compatibility tests; the host mounts false when dsh-taskboard may coexist. */
    compat?: boolean;
}): TaskCenterRoute[];
