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
import { createObservationLlm } from "./host/observation-llm.js";
import { readUnifiedSettings } from "./shared/settings.js";
import { ExecutionEngine } from "./host/execution.js";
import { SchedulerService } from "./host/scheduler.js";
import { createGitIsolation } from "./host/git-execution.js";
import type { TaskV3 } from "./shared/task-v3.js";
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
export function apply(ctx: HostContext): void {
  const dshHome = resolveDshHome();
  const store = new LedgerStore({ filePath: defaultLedgerPath(dshHome) });
  const service = new TaskCenterService({ store });
  const readSettings = () => {
    try { return readUnifiedSettings(service.snapshot() as unknown as { settings?: Record<string, unknown> }); }
    catch { return undefined; }
  };
  const observationLlm = createObservationLlm({
    llm: () => {
      try { return ctx.get?.("llm") as never; } catch { return undefined; }
    },
    model: () => readSettings()?.model,
  });
  service.observationRunner = createObservationRunner(service, {
    dshHome,
    llm: observationLlm,
    aiEnabled: () => { const settings = readSettings(); return settings !== undefined && settings.aiBudget > 0 && Boolean(settings.model); },
    maxAiCalls: () => readSettings()?.aiBudget ?? 10,
  });

  // Host-side incremental observation scan: skipped when settings.scanEnabled is false.
  const scanIntervalMs = Number(process.env.DSH_KANBAN_MASTER_SCAN_INTERVAL_MS) > 0
    ? Number(process.env.DSH_KANBAN_MASTER_SCAN_INTERVAL_MS) : 5 * 60_000;
  const runAutoScan = (): void => {
    void (async () => {
      try {
        await service.ready();
        const settings = readSettings();
        if (settings === undefined || !settings.scanEnabled) return;
        const runner = service.observationRunner;
        if (runner === undefined || runner.running) return;
        await runner.start("incremental");
      } catch { /* auto scan is best effort */ }
    })();
  };
  const scanInterval = setInterval(runAutoScan, Math.max(10, scanIntervalMs));
  (scanInterval as unknown as { unref?: () => void }).unref?.();
  const scanInitial = setTimeout(runAutoScan, Math.max(10, Math.min(15_000, scanIntervalMs)));
  (scanInitial as unknown as { unref?: () => void }).unref?.();
  ctx.effect?.(() => () => { clearInterval(scanInterval); clearTimeout(scanInitial); }, "dsh-kanban-master: observation auto scan");

  // Stable Cordis service for other plugins: reads/subscriptions and dispatch.
  try { ctx.provide?.("taskCenter", service); } catch { ctx.logger?.warn?.("[dsh-kanban-master] taskCenter service unavailable"); }

  ctx.effect?.(() => () => { void service.close(); }, "dsh-kanban-master: service lifetime");

  let activeWorkspaces: WorkspaceFace | undefined;
  const workspacePathForTask = (task: TaskV3): string | undefined => {
    try {
      const workspacePath = activeWorkspaces?.get(task.workspaceId)?.path;
      if (typeof workspacePath === "string" && workspacePath.length > 0) return workspacePath;
    } catch { /* workspace registry is optional */ }
    return task.workspacePath;
  };
  service.workspacePathForTask = workspacePathForTask;
  service.gitIsolation = createGitIsolation();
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
        cwdForTask: (task) => workspacePathForTask(task as TaskV3),
        applyPermission: (sessionId, permission) => {
          try {
            const get = (agentCtx as unknown as { get?: (name: string) => any }).get;
            const permissionPresets = get?.("permissionPresets");
            const sessions = get?.("sessions");
            const session = sessions?.get?.(sessionId);
            if (session !== undefined && typeof permissionPresets?.set === "function") permissionPresets.set(session, permission);
          } catch { /* permission application is best effort */ }
        },
      });
      const engine = new ExecutionEngine({
        service, backend, maxConcurrent: 3, retryPolicy: DEFAULT_RETRY_POLICY,
        workspacePathForTask, gitIsolation: service.gitIsolation,
      });
      const supervisor = new RunSupervisor({ service, engine, backend });
      engine.supervisor = supervisor;
      service.executionEngine = engine;
      const scheduler = new SchedulerService({ service, dispatch: (taskId) => engine.startTask(taskId) });
      service.scheduler = scheduler;
      scheduler.start();
      if (typeof agentCtx.effect === "function") {
        agentCtx.effect(() => () => {
          scheduler.dispose();
          if (service.scheduler === scheduler) delete service.scheduler;
          if (service.executionEngine === engine) delete service.executionEngine;
        }, "dsh-kanban-master: execution engine");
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
