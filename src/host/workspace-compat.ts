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

interface WorkspaceEnvironmentRegistryLike {
  readonly environments?: {
    mainDirectory?: (id: string) => unknown;
    get?: (id: string) => { readonly resources?: readonly unknown[] } | undefined;
  };
}

/** Read one environment resource list's main directory (the first `dir` entry). */
function resourceMainDirectory(resources: unknown): string | undefined {
  if (!Array.isArray(resources)) return undefined;
  for (const resource of resources) {
    if (resource === null || typeof resource !== "object") continue;
    const entry = resource as { readonly kind?: unknown; readonly path?: unknown };
    if (entry.kind === "dir" && typeof entry.path === "string" && entry.path.length > 0) return entry.path;
  }
  return undefined;
}

/**
 * Main directory of a live workspace record.
 * Prefers the DSH 0.4 environment API, then the legacy `path`, then a
 * structural environment record when only `environments.get` exists.
 */
export function workspaceMainDirectory(registry: unknown, workspace: unknown): string | undefined {
  if (workspace === null || typeof workspace !== "object") return undefined;
  const record = workspace as WorkspaceDirectoryRecord;
  const environments = (registry as WorkspaceEnvironmentRegistryLike | undefined)?.environments;
  const environmentId = record.defaultEnvironmentId;
  if (typeof environmentId === "string" && environmentId.length > 0) {
    if (typeof environments?.mainDirectory === "function") {
      try {
        const directory = environments.mainDirectory(environmentId);
        if (typeof directory === "string" && directory.length > 0) return directory;
      } catch { /* fall through to a structural read or the legacy field */ }
    }
    if (typeof environments?.get === "function") {
      try {
        const directory = resourceMainDirectory(environments.get(environmentId)?.resources);
        if (directory !== undefined) return directory;
      } catch { /* fall through to the legacy field */ }
    }
  }
  return typeof record.path === "string" && record.path.length > 0 ? record.path : undefined;
}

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
export function readStoredWorkspaceRows(raw: unknown): StoredWorkspaceRow[] {
  if (raw === null || typeof raw !== "object") return [];
  const document = raw as {
    readonly tables?: { readonly workspaces?: unknown; readonly environments?: unknown };
    readonly global?: { readonly workspaceIds?: unknown };
  };
  const workspaces = document.tables?.workspaces;
  const workspaceTable = workspaces !== null && typeof workspaces === "object" && !Array.isArray(workspaces)
    ? workspaces as Record<string, unknown> : {};
  const environments = document.tables?.environments;
  const environmentTable = environments !== null && typeof environments === "object" && !Array.isArray(environments)
    ? environments as Record<string, unknown> : {};
  const orderedIds = Array.isArray(document.global?.workspaceIds)
    ? document.global.workspaceIds.filter((id): id is string => typeof id === "string")
    : Object.keys(workspaceTable);
  const rows: StoredWorkspaceRow[] = [];
  for (const id of orderedIds) {
    const value = workspaceTable[id];
    if (value === null || typeof value !== "object") continue;
    const record = value as { readonly path?: unknown; readonly defaultEnvironmentId?: unknown; readonly sessionIds?: unknown };
    const sessionIds = Array.isArray(record.sessionIds)
      ? record.sessionIds.filter((sessionId): sessionId is string => typeof sessionId === "string") : [];
    let directory: string | undefined;
    if (typeof record.defaultEnvironmentId === "string" && record.defaultEnvironmentId.length > 0) {
      const environment = environmentTable[record.defaultEnvironmentId];
      if (environment !== null && typeof environment === "object") {
        directory = resourceMainDirectory((environment as { readonly resources?: unknown }).resources);
      }
    }
    if (directory === undefined && typeof record.path === "string" && record.path.length > 0) directory = record.path;
    rows.push({ id, sessionIds, ...(directory === undefined ? {} : { path: directory }) });
  }
  return rows;
}
