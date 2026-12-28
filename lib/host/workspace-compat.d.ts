/**
 * DSH workspace compatibility for the 0.3 -> 0.4 transition.
 *
 * DSH 0.4 (`workspace` storage domain v3) removed `Workspace.path`: a
 * workspace owns an environment named by `defaultEnvironmentId`, and its main
 * directory is read through `ctx.workspaceRegistry.environments.mainDirectory`.
 * Older hosts expose only the flat `path` field. Every plugin reader goes
 * through these helpers so both shapes resolve to the same directory.
 *
 * Stored `storages/workspace.json` snapshots follow the same split: v2 keeps
 * `tables.workspaces[*].path`, v3 keeps the directory in
 * `tables.environments[defaultEnvironmentId].resources`.
 */
export interface WorkspaceDirectoryRecord {
    readonly id?: unknown;
    readonly title?: unknown;
    readonly path?: unknown;
    readonly defaultEnvironmentId?: unknown;
}
/**
 * Main directory of a live workspace record.
 * Prefers the DSH 0.4 environment API, then the legacy `path`, then a
 * structural environment record when only `environments.get` exists.
 */
export declare function workspaceMainDirectory(registry: unknown, workspace: unknown): string | undefined;
export interface StoredWorkspaceRow {
    readonly id: string;
    readonly sessionIds: string[];
    readonly path?: string;
}
/**
 * Read workspace rows from a stored `workspace.json` snapshot, accepting both
 * the v2 `path` shape and the v3 environment shape. Unknown or malformed rows
 * are skipped; a workspace without a readable directory still keeps its
 * session-id mapping.
 */
export declare function readStoredWorkspaceRows(raw: unknown): StoredWorkspaceRow[];
