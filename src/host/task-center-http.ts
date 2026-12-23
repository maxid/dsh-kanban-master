/**
 * INT-204 HTTP/SSE adapter for the Task Center.
 *
 * All three prefixes go through the same owner-only admission before any
 * routing or JSON parsing. The new API lives at /kanban-master/api; the old
 * /super-kanban/api and /dsh-taskboard state routes are read-only projections.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import type { TaskLedgerV3 } from "../shared/ledger-v3.js";
import type { TaskV3 } from "../shared/task-v3.js";
import { blockedByDependency } from "../shared/gates.js";
import { ownerAdmission, unauthorizedMessage, type OwnerAdmissionConnection } from "./owner-auth.js";
import { TaskCenterService, taskCenterErrorStatus } from "./task-center.js";
import { applyImport, exportCsv, exportLedger, previewImport } from "./transfer.js";
import { activeGroupPlans } from "./group-runner.js";

export const TASK_CENTER_API_PREFIX = "/kanban-master/api";
export const SUPER_KANBAN_COMPAT_PREFIX = "/super-kanban/api";
export const TASKBOARD_COMPAT_PREFIX = "/dsh-taskboard";
export const TASK_CENTER_PREFIXES = [
  TASK_CENTER_API_PREFIX,
  SUPER_KANBAN_COMPAT_PREFIX,
  TASKBOARD_COMPAT_PREFIX,
] as const;

export interface TaskCenterRoute {
  prefix: string;
  handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => Promise<void>;
}

const JSON_HEADERS = Object.freeze({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  try {
    if (res.headersSent) { res.end(); return; }
    res.writeHead(status, JSON_HEADERS);
    res.end(JSON.stringify(body));
  } catch { /* socket already closed */ }
}

async function readJson(req: IncomingMessage, limit = 1_000_000): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > limit) throw Object.assign(new Error("request body too large"), { code: "payload-too-large" });
    chunks.push(buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("request body must be JSON"), { code: "invalid-json" });
  }
}

function admissionGate(
  connection: OwnerAdmissionConnection | null | undefined,
  req: IncomingMessage,
  res: ServerResponse,
  peer: unknown,
): boolean {
  const admission = ownerAdmission(connection, req, peer);
  if (admission.ok) return true;
  if (admission.error) console.warn("[dsh-kanban-master] admission failed");
  sendJson(res, admission.status, { ok: false, error: "unauthorized", message: unauthorizedMessage(admission.status) });
  return false;
}

function statusForError(error: unknown): { status: number; code: string; message: string } {
  const base = taskCenterErrorStatus(error);
  if ((error as { code?: string })?.code === "invalid-json") return { status: 400, code: "invalid-json", message: "request body must be JSON" };
  if ((error as { code?: string })?.code === "payload-too-large") return { status: 413, code: "payload-too-large", message: "request body is too large" };
  if (base.status === 500) console.warn("[dsh-kanban-master] request failed");
  return base;
}

function parseSince(req: IncomingMessage, url: URL): number | null {
  const raw = url.searchParams.get("since") ?? req.headers["last-event-id"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

/**
 * Open a revisioned SSE stream. A reconnect with Last-Event-ID == current
 * revision gets no duplicate snapshot; an older cursor gets exactly one
 * current-revision snapshot and then live change events.
 */
async function serveEvents(service: TaskCenterService, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const ledger = await service.ready();
  const since = parseSince(req, url);
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "connection": "keep-alive",
    "x-accel-buffering": "no",
  });
  const writeEvent = (name: string, data: unknown, id?: number): void => {
    try {
      if (id !== undefined) res.write(`id: ${id}\n`);
      res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch { cleanup(); }
  };
  let lastSent = ledger.revision;
  let cleaned = false;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    if (keepAlive !== undefined) clearInterval(keepAlive);
    unsubscribe?.();
    try { res.end(); } catch { /* already closed */ }
  };
  res.on("close", cleanup);
  req.on("aborted", cleanup);
  res.write(`event: hello\ndata: ${JSON.stringify({ revision: ledger.revision })}\n\n`);
  if (since === null || since !== ledger.revision) {
    writeEvent("snapshot", { revision: ledger.revision, resync: since !== null }, ledger.revision);
  }
  unsubscribe = service.subscribe((next) => {
    if (next.revision <= lastSent) return;
    lastSent = next.revision;
    writeEvent("change", { revision: next.revision }, next.revision);
  });
  keepAlive = setInterval(() => {
    try { res.write(": keepalive\n\n"); } catch { cleanup(); }
  }, 15_000);
  keepAlive.unref?.();
}

function legacySuperKanbanTask(task: TaskV3): Record<string, unknown> {
  const legacyStatus = task.status === "done" ? "done"
    : task.status === "archived" ? "done"
      : task.status === "in_review" ? "in_progress"
        : task.status === "canceled" ? "backlog"
          : task.status;
  return { ...task, status: legacyStatus, blocked: task.blocked === true };
}

function legacyTaskboardTask(task: TaskV3): Record<string, unknown> {
  const urgency = task.priority === "P0" ? "urgent" : task.priority === "P1" || task.priority === "P2" ? "normal" : "relaxed";
  return { ...task, urgency, version: task.version };
}

function legacyState(ledger: TaskLedgerV3, prefix: string): Record<string, unknown> {
  const { schemaVersion: _schemaVersion, tasks, settings, revision, ...rest } = ledger;
  const settingsRecord = (settings ?? {}) as Record<string, unknown>;
  if (prefix === SUPER_KANBAN_COMPAT_PREFIX) {
    return {
      ok: true, compatibility: { mode: "read-only", via: "task-center" },
      ...rest, settings: settingsRecord.superKanban ?? {}, revision,
      tasks: tasks.map(legacySuperKanbanTask),
    };
  }
  return {
    schemaVersion: 1, revision, compatibility: { mode: "read-only", via: "task-center" },
    ...rest, settings: settingsRecord.taskboard ?? {},
    tasks: tasks.map(legacyTaskboardTask),
  };
}

function importMode(value: unknown): "merge" | "replace" {
  return value === "replace" ? "replace" : "merge";
}

export interface TaskCenterWorkspaceRow { id: string; path?: string; title?: string }
export type TaskCenterWorkspaceSource = () => readonly TaskCenterWorkspaceRow[] | undefined;

function workspaceRows(workspaces?: TaskCenterWorkspaceSource): TaskCenterWorkspaceRow[] {
  if (workspaces === undefined) return [];
  try {
    const rows = workspaces();
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => ({ id: String(row.id), ...(typeof row.title === "string" ? { title: row.title } : {}), ...(typeof row.path === "string" ? { path: row.path } : {}) }));
  }
  catch { return []; }
}

/** Returns local workspace IDs, or null when the host registry is unavailable. */
function localWorkspaceIds(workspaces?: TaskCenterWorkspaceSource): Set<string> | null {
  if (workspaces === undefined) return null;
  try {
    const rows = workspaces();
    return Array.isArray(rows) ? new Set(rows.map((row) => String(row.id))) : null;
  } catch { return null; }
}

function createMainHandler(service: TaskCenterService, workspaces?: TaskCenterWorkspaceSource): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const route = url.pathname === TASK_CENTER_API_PREFIX ? "/" : url.pathname.slice(TASK_CENTER_API_PREFIX.length);
    const method = (req.method ?? "GET").toUpperCase();
    try {
      if (method === "GET" && route === "/health") {
        const ledger = await service.ready();
        sendJson(res, 200, { ok: true, revision: ledger.revision });
        return;
      }
      if (method === "GET" && route === "/state") {
        const ledger = await service.ready();
        sendJson(res, 200, {
          ok: true, revision: ledger.revision, ledger, workspaces: workspaceRows(workspaces),
          workspacesKnown: localWorkspaceIds(workspaces) !== null,
          executionRuntime: { protocol: 2, attached: !!service.executionEngine },
          scanRunning: service.observationRunner?.running === true,
          dependencyBlocks: blockedByDependency(ledger.tasks, ledger.settings),
          groupPlans: activeGroupPlans(ledger, service.executionEngine?.maxConcurrent),
        });
        return;
      }
      if (method === "GET" && route === "/workspaces") {
        sendJson(res, 200, { ok: true, workspaces: workspaceRows(workspaces) });
        return;
      }
      if (method === "GET" && route === "/export") {
        const ledger = await service.ready();
        const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
        const body = format === "csv" ? exportCsv(ledger) : exportLedger(ledger);
        res.writeHead(200, {
          "content-type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="dsh-kanban-master-export.${format}"`,
          "cache-control": "no-store",
        });
        res.end(body);
        return;
      }
      if (method === "POST" && (route === "/import/preview" || route === "/import/apply")) {
        const body = await readJson(req) as { input?: unknown; mode?: unknown; workspaceMap?: unknown };
        const input = body.input;
        const mode = importMode(body.mode);
        const ledger = await service.ready();
        const localIds = localWorkspaceIds(workspaces);
        const withMissing = (preview: ReturnType<typeof previewImport>) => ({
          ...preview,
          missingWorkspaces: preview.ok && localIds !== null
            ? (preview.workspaces ?? []).filter((workspace) => !localIds.has(workspace.id))
            : [],
        });
        if (route === "/import/preview") {
          sendJson(res, 200, { ok: true, preview: withMissing(previewImport(ledger, input, mode, body.workspaceMap)) });
          return;
        }
        const preview = previewImport(ledger, input, mode, body.workspaceMap);
        if (!preview.ok) { sendJson(res, 400, { ok: false, error: "invalid-input", message: preview.error ?? "invalid import" }); return; }
        const result = await applyImport(service.store, input, mode, body.workspaceMap);
        sendJson(res, 200, { ok: true, result });
        return;
      }
      if (method === "GET" && route === "/tasks") {
        const status = url.searchParams.get("status") ?? undefined;
        const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
        if (url.searchParams.has("limit") || url.searchParams.has("cursor")) {
          const result = await service.listTasksPage({
            status,
            workspaceId,
            limit: url.searchParams.get("limit") ?? undefined,
            cursor: url.searchParams.get("cursor") ?? undefined,
          });
          sendJson(res, 200, {
            ok: true, revision: result.revision, tasks: result.data.items,
            total: result.data.total, nextCursor: result.data.nextCursor,
          });
          return;
        }
        const result = await service.listTasks({ status, workspaceId });
        sendJson(res, 200, { ok: true, revision: result.revision, tasks: result.data });
        return;
      }
      if (method === "GET" && route === "/changes") {
        const raw = url.searchParams.get("since");
        if (raw === null || !/^\d+$/.test(raw.trim())) {
          sendJson(res, 400, { ok: false, error: "invalid-input", message: "since must be a non-negative integer" });
          return;
        }
        const result = await service.deltaSince(Number(raw.trim()));
        sendJson(res, 200, { ok: true, revision: result.revision, ...result.data });
        return;
      }
      if (method === "GET" && route.startsWith("/tasks/")) {
        let id: string;
        try { id = decodeURIComponent(route.slice("/tasks/".length)); } catch { throw Object.assign(new Error("bad task id"), { code: "invalid-input" }); }
        const result = await service.getTask(id);
        sendJson(res, 200, { ok: true, revision: result.revision, task: result.data });
        return;
      }
      if (method === "GET" && route === "/events") {
        await serveEvents(service, req, res, url);
        return;
      }
      if (method === "POST" && route === "/command") {
        let body: unknown;
        try { body = await readJson(req); } catch (error) {
          const mapped = statusForError(error);
          sendJson(res, mapped.status, { ok: false, error: mapped.code, message: mapped.message });
          return;
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          sendJson(res, 400, { ok: false, error: "invalid-input", message: "body must be {op,payload}" });
          return;
        }
        const command = body as { op?: unknown; payload?: unknown };
        if (typeof command.op !== "string" || command.op.length === 0) {
          sendJson(res, 400, { ok: false, error: "invalid-input", message: "op must be a non-empty string" });
          return;
        }
        if (command.payload !== undefined && (typeof command.payload !== "object" || command.payload === null || Array.isArray(command.payload))) {
          sendJson(res, 400, { ok: false, error: "invalid-input", message: "payload must be an object" });
          return;
        }
        const result = await service.dispatch(command.op, (command.payload ?? {}) as Record<string, unknown>);
        sendJson(res, 200, { ok: true, data: result.data, revision: result.revision });
        return;
      }
      if (route === "/health" || route === "/state" || route === "/workspaces" || route === "/export" || route === "/import/preview" || route === "/import/apply" || route === "/tasks" || route === "/changes" || route === "/events" || route === "/command" || route.startsWith("/tasks/")) {
        sendJson(res, 405, { ok: false, error: "method-not-allowed", message: "method not allowed" });
        return;
      }
      sendJson(res, 404, { ok: false, error: "not-found", message: "not found" });
    } catch (error) {
      const mapped = statusForError(error);
      sendJson(res, mapped.status, { ok: false, error: mapped.code, message: mapped.message });
    }
  };
}

function createCompatHandler(service: TaskCenterService, prefix: string): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const route = url.pathname === prefix ? "/" : url.pathname.slice(prefix.length);
    if (prefix === TASKBOARD_COMPAT_PREFIX && route === "/state" || prefix === SUPER_KANBAN_COMPAT_PREFIX && route === "/state") {
      if ((req.method ?? "GET").toUpperCase() !== "GET") {
        sendJson(res, 405, { ok: false, error: "read-only-compat", message: "legacy prefixes are read-only; use /kanban-master/api/command" });
        return;
      }
      const ledger = await service.ready();
      res.setHeader?.("x-task-center-compat", "read-only");
      sendJson(res, 200, legacyState(ledger, prefix));
      return;
    }
    sendJson(res, 404, { ok: false, error: "not-found", message: "legacy read-only compatibility only serves /state" });
  };
}

export function createTaskCenterRoutes(options: {
  service: TaskCenterService;
  connection?: OwnerAdmissionConnection | null;
  workspaces?: TaskCenterWorkspaceSource;
  /** Default true for compatibility tests; the host mounts false when dsh-taskboard may coexist. */
  compat?: boolean;
}): TaskCenterRoute[] {
  const { service, connection, workspaces } = options;
  const main = createMainHandler(service, workspaces);
  const routes: TaskCenterRoute[] = [
    { prefix: TASK_CENTER_API_PREFIX, handler: async (req, res, peer) => {
      if (!admissionGate(connection, req, res, peer)) return;
      await main(req, res);
    } },
  ];
  if (options.compat !== false) {
    for (const prefix of [SUPER_KANBAN_COMPAT_PREFIX, TASKBOARD_COMPAT_PREFIX]) {
      const compat = createCompatHandler(service, prefix);
      routes.push({ prefix, handler: async (req, res, peer) => {
        if (!admissionGate(connection, req, res, peer)) return;
        await compat(req, res);
      } });
    }
  }
  return routes;
}
