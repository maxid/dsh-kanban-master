/**
 * dsh-kanban-master — host entry (M2 Task Center core).
 *
 * Mounts the single v3 ledger store, the owner-only HTTP/SSE Task Center API,
 * the read-only legacy state projections and the stable `taskCenter` service.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { defaultLedgerPath } from "./host/ledger-store.js";
import { LedgerStore } from "./host/ledger-store.js";
import { TaskCenterService } from "./host/task-center.js";
import { createTaskCenterRoutes } from "./host/task-center-http.js";
import type { OwnerAdmissionConnection } from "./host/owner-auth.js";
import { createObservationRunner } from "./host/observation.js";
import { ExecutionEngine } from "./host/execution.js";
import { DEFAULT_RETRY_POLICY } from "./host/retry-policy.js";
import { RunSupervisor } from "./host/run-supervisor.js";
import { createDshExecutionBackend, type DshAgentsLike, type DshGoalsLike } from "./host/dsh-execution-backend.js";
import { createDeterministicTestExecutionBackend } from "./host/test-execution-backend.js";
import { resolveDshHome } from "./host/dsh-home.js";
import { registerTaskboardTools, workspaceFace, type WorkspaceFace } from "./host/tools.js";
import {
  PROTOCOL_SECTION_NAME,
  PROTOCOL_SECTION_ORDER,
  TASKBOARD_PROTOCOL,
} from "./host/protocol-text.js";

export const name = "dsh-kanban-master";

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
  register: (tool: { name: string }) => unknown;
}

interface SystemPromptFace {
  section: (options: { name: string; order: number; text: string }) => (() => void) | void;
}

interface InjectContext {
  connection?: OwnerAdmissionConnection;
  webServer?: WebServerFace;
  workspaceRegistry?: unknown;
  tools?: ToolRegistryFace;
  systemPrompt?: SystemPromptFace;
  agents?: DshAgentsLike;
  effect?: (callback: () => (() => void) | void, label?: string) => unknown;
}

/** Minimal structural host-context face used by the entry. */
interface HostContext {
  logger?: HostLogger;
  effect?: (callback: () => (() => void) | void, label?: string) => unknown;
  inject?: (dependencies: string[], callback: (context: InjectContext) => void) => unknown;
  provide?: (name: string, value: unknown) => unknown;
}

/**
 * Mount the host half.
 * @param ctx - Cordis host context of the mounted bundle.
 */
export function apply(ctx: HostContext): void {
  const dshHome = resolveDshHome();
  const store = new LedgerStore({ filePath: defaultLedgerPath(dshHome) });
  const service = new TaskCenterService({ store });
  service.observationRunner = createObservationRunner(service, { dshHome });

  // Stable Cordis service for other plugins: reads/subscriptions and dispatch.
  try { ctx.provide?.("taskCenter", service); } catch { ctx.logger?.warn?.("[dsh-kanban-master] taskCenter service unavailable"); }

  ctx.effect?.(() => () => { void service.close(); }, "dsh-kanban-master: service lifetime");

  let activeWorkspaces: WorkspaceFace | undefined;
  ctx.inject?.(["workspaceRegistry"], (wsCtx) => {
    try { activeWorkspaces = workspaceFace(wsCtx.workspaceRegistry); } catch { activeWorkspaces = undefined; }
  });

  ctx.inject?.(["tools", "systemPrompt"], (toolCtx) => {
    try {
      if (toolCtx.tools !== undefined) {
        const disposeTools = registerTaskboardTools(
          { tools: toolCtx.tools },
          { service, workspaces: () => activeWorkspaces, now: () => Date.now() },
          "kanban_",
        );
        const cleanup = (): void => { for (const dispose of disposeTools.splice(0)) { try { dispose(); } catch { /* ignore */ } } };
        if (typeof toolCtx.effect === "function") toolCtx.effect(() => cleanup, "dsh-kanban-master: taskboard tools");
      }
    } catch { ctx.logger?.warn?.("[dsh-kanban-master] taskboard tools failed to register"); }
    try {
      if (toolCtx.systemPrompt !== undefined && typeof toolCtx.systemPrompt.section === "function") {
        const dispose = toolCtx.systemPrompt.section({ name: PROTOCOL_SECTION_NAME, order: PROTOCOL_SECTION_ORDER, text: TASKBOARD_PROTOCOL.replaceAll("taskboard_", "kanban_") });
        if (typeof toolCtx.effect === "function") toolCtx.effect(() => dispose, "dsh-kanban-master: protocol section");
      }
    } catch { ctx.logger?.warn?.("[dsh-kanban-master] protocol section failed to register"); }
  });

  ctx.inject?.(["agents"], (agentCtx) => {
    const agents = agentCtx.agents;
    const testBackend = process.env.DSH_KANBAN_MASTER_TEST_BACKEND === "1";
    if (!testBackend && (agents === undefined || typeof agents.create !== "function" || typeof agents.resume !== "function")) return;
    try {
      const backend = testBackend ? createDeterministicTestExecutionBackend() : createDshExecutionBackend({
        agents: agents as DshAgentsLike,
        goals: () => {
          try { return (agentCtx as unknown as { get?: (name: string) => unknown }).get?.("goals") as DshGoalsLike | undefined; }
          catch { return undefined; }
        },
      });
      const engine = new ExecutionEngine({ service, backend, maxConcurrent: 3, retryPolicy: DEFAULT_RETRY_POLICY });
      const supervisor = new RunSupervisor({ service, engine, backend });
      engine.supervisor = supervisor;
      service.executionEngine = engine;
      if (typeof agentCtx.effect === "function") {
        agentCtx.effect(() => () => { if (service.executionEngine === engine) delete service.executionEngine; }, "dsh-kanban-master: execution engine");
      }
      void supervisor.reconcile().then(async () => { try { await engine.reconcile(); } catch { /* queued runs can be retried after host restart */ } try { engine.schedulePendingRetries(); } catch { /* best effort */ } }).catch(() => { /* host recovery is best effort */ });
    } catch { ctx.logger?.warn?.("[dsh-kanban-master] execution engine wiring failed"); }
  });

  ctx.inject?.(["connection", "webServer"], (webCtx) => {
    const webServer = webCtx.webServer;
    if (webServer === undefined || typeof webServer.register !== "function") return;
    for (const route of createTaskCenterRoutes({ service, connection: webCtx.connection, workspaces: () => activeWorkspaces?.list() ?? [], compat: false })) {
      const register = (): (() => void) | void => webServer.register({
        kind: "prefix",
        path: route.prefix,
        auth: "required",
        handler: (req, res, peer) => route.handler(req, res, peer),
      });
      try {
        if (typeof webCtx.effect === "function") webCtx.effect(register, `dsh-kanban-master: ${route.prefix}`);
        else register();
      } catch {
        ctx.logger?.warn?.(`[dsh-kanban-master] failed to register ${route.prefix}`);
      }
    }
  });

  const message = "[dsh-kanban-master] loaded (M2 task center)";
  ctx.logger?.info?.(message);
  console.info(message);
}
