/**
 * dsh-kanban-master — host entry (M2 Task Center core).
 *
 * Mounts the single v3 ledger store, the owner-only HTTP/SSE Task Center API,
 * the read-only legacy state projections and the stable `taskCenter` service.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { openLedgerStore } from "./host/ledger-open.js";
import { TaskCenterService } from "./host/task-center.js";
import { createTaskCenterRoutes } from "./host/task-center-http.js";
import type { OwnerAdmissionConnection } from "./host/owner-auth.js";
import { createObservationRunner } from "./host/observation.js";
import { createObservationLlm } from "./host/observation-llm.js";
import { readUnifiedSettings } from "./shared/settings.js";
import { ExecutionEngine } from "./host/execution.js";
import { startGroupRunner } from "./host/group-runner.js";
import { SchedulerService } from "./host/scheduler.js";
import { createGitIsolation } from "./host/git-execution.js";
import type { TaskV3 } from "./shared/task-v3.js";
import { DEFAULT_RETRY_POLICY } from "./host/retry-policy.js";
import { RunSupervisor } from "./host/run-supervisor.js";
import { createDshExecutionBackend, type DshAgentsLike, type DshGoalsLike } from "./host/dsh-execution-backend.js";
import { createDeterministicTestExecutionBackend } from "./host/test-execution-backend.js";
import { resolveDshHome } from "./host/dsh-home.js";
import { registerTaskboardTools, workspaceFace, type WorkspaceFace } from "./host/tools.js";
import { workspaceMainDirectory } from "./host/workspace-compat.js";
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
  agentDefaultModel?: { currentSelection(): TaskV3["model"] };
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
  const store = openLedgerStore({ dshHome });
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
    aiEnabled: () => { const settings = readSettings(); return settings?.aiEnabled === true && settings.aiBudget > 0 && Boolean(settings.model); },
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
  ctx.effect?.(() => () => { clearInterval(scanInterval); clearTimeout(scanInitial); service.observationRunner?.cancel(); }, "dsh-kanban-master: observation auto scan");

  // Stable Cordis service for other plugins: reads/subscriptions and dispatch.
  try { ctx.provide?.("taskCenter", service); } catch { ctx.logger?.warn?.("[dsh-kanban-master] taskCenter service unavailable"); }

  ctx.effect?.(() => () => { void service.close(); }, "dsh-kanban-master: service lifetime");

  let activeWorkspaces: WorkspaceFace | undefined;
  let registry: {
    archivedSessionIds?: readonly string[];
    get(id: string): { id?: string; title?: string; path?: string; defaultEnvironmentId?: string; attachSession?(id: string): Promise<void> } | undefined;
    create?(path: string, title?: string): Promise<{ id: string; title?: string; path?: string; defaultEnvironmentId?: string }> | { id: string; title?: string; path?: string; defaultEnvironmentId?: string };
  } | undefined;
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
    registry = wsCtx.workspaceRegistry as typeof registry;
    activeWorkspaces = workspaceFace(registry);
    const registryFace = registry;
    service.workspaceCreator = async ({ path, title }) => {
      if (typeof registryFace?.create !== "function") throw new Error("当前宿主不支持创建工作区");
      const created = await registryFace.create(path, title);
      const directory = (typeof created.path === "string" && created.path.length > 0)
        ? created.path
        : workspaceMainDirectory(registryFace, created) ?? path;
      return {
        id: created.id,
        ...(typeof created.title === "string" ? { title: created.title } : {}),
        path: directory,
      };
    };
    wsCtx.effect?.(() => () => {
      if (registry === wsCtx.workspaceRegistry) {
        registry = undefined;
        activeWorkspaces = undefined;
        service.workspaceCreator = undefined;
      }
    }, "dsh-kanban-master: workspace registry");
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

  // The desktop profile can load or replace its default model after agents.
  // Keep tasks with an explicit model independent of that service's lifetime.
  let defaultModel: InjectContext["agentDefaultModel"];
  ctx.inject?.(["agentDefaultModel"], (modelCtx) => {
    const service = modelCtx.agentDefaultModel;
    defaultModel = service;
    modelCtx.effect?.(() => () => {
      if (defaultModel === service) defaultModel = undefined;
    }, "dsh-kanban-master: default model");
  });

  ctx.inject?.(["agents"], (agentCtx) => {
    const agents = agentCtx.agents;
    const testBackend = process.env.DSH_KANBAN_MASTER_TEST_BACKEND === "1";
    if (!testBackend && (agents === undefined || typeof agents.create !== "function" || typeof agents.resume !== "function")) return;
    try {
      const backend = testBackend ? createDeterministicTestExecutionBackend() : createDshExecutionBackend({
        agents: agents as DshAgentsLike,
        getService: (name) => name === "agentDefaultModel"
          ? defaultModel ?? agentCtx.get?.(name) ?? ctx.get?.(name)
          : agentCtx.get?.(name),
        goals: () => {
          try { return agentCtx.get?.("goals") as DshGoalsLike | undefined; }
          catch { return undefined; }
        },
        isArchived: (sessionId) => registry?.archivedSessionIds?.includes(sessionId) ?? false,
        cwdForTask: (task) => {
          const root = task.isolation === "worktree" && task.workspacePath ? task.workspacePath : workspacePathForTask(task as TaskV3);
          if (!root) throw new Error("工作区路径不可用，请检查 DSH 工作区是否仍存在");
          return root;
        },
        attachSession: async (task, sessionId) => {
          const workspace = registry?.get(task.workspaceId);
          // DSH 0.3 accepted only sessions whose cwd matched the registered root;
          // 0.4 compares membership by id, but keep worktree sessions ungrouped.
          const workspaceDirectory = workspaceMainDirectory(registry, workspace);
          if (task.isolation === "worktree" && task.workspacePath !== workspaceDirectory) return;
          await workspace?.attachSession?.(sessionId);
        },
        applyPermission: async (sessionId, permission) => {
          const presets = agentCtx.get?.("permissionPresets") as { set(session: unknown, permission: string): unknown } | undefined;
          const sessions = agentCtx.get?.("sessions") as { get(id: string): unknown } | undefined;
          const session = sessions?.get?.(sessionId);
          if (!session || !presets?.set) throw new Error(`无法应用执行权限 ${permission}，已中止启动`);
          await presets.set(session, permission);
        },
      });
      const engine = new ExecutionEngine({
        service, backend, maxConcurrent: 3, retryPolicy: DEFAULT_RETRY_POLICY,
        workspacePathForTask, gitIsolation: service.gitIsolation,
      });
      const supervisor = new RunSupervisor({
        service, engine, backend,
        async restoringSessions() {
          const restoration = agentCtx.get?.("sessionAutoResume") as {
            watch(signal: AbortSignal): AsyncIterable<{ items: { sessionId: string; status: string }[] }>;
          } | undefined;
          const pending = new Set<string>();
          if (!restoration?.watch) return pending;
          const abort = new AbortController();
          try {
            for await (const view of restoration.watch(abort.signal)) {
              for (const item of view.items) {
                if (["queued", "resuming", "awaiting-decision"].includes(item.status)) pending.add(item.sessionId);
              }
              break;
            }
          } finally { abort.abort(); }
          return pending;
        },
      });
      engine.supervisor = supervisor;
      service.executionEngine = engine;
      const scheduler = new SchedulerService({ service, dispatch: (taskId) => engine.startTask(taskId, { scheduled: true }) });
      let stopGroups: (() => void) | undefined;
      let recoveryTimer: ReturnType<typeof setInterval> | undefined;
      service.scheduler = scheduler;
      scheduler.start();
      if (typeof agentCtx.effect === "function") {
        agentCtx.effect(() => () => {
          stopGroups?.();
          clearInterval(recoveryTimer);
          engine.dispose();
          void backend.dispose?.();
          scheduler.dispose();
          if (service.scheduler === scheduler) delete service.scheduler;
          if (service.executionEngine === engine) delete service.executionEngine;
        }, "dsh-kanban-master: execution engine");
      }
      void (async () => {
        await service.ready();
        if (service.executionEngine !== engine) return;
        await engine.reconcile();
        if (service.executionEngine !== engine) return;
        await engine.recoverRetryableFailures();
        if (service.executionEngine !== engine) return;
        engine.schedulePendingRetries();
        stopGroups = startGroupRunner(service, engine);
        // A quick restart can precede lease expiry or the desktop's own restoration decision.
        let checking = false;
        recoveryTimer = setInterval(() => {
          if (checking || service.executionEngine !== engine) return;
          const outstanding = service.snapshot().tasks.some((task) => task.executions.some((run) =>
            (run.outcome === "running" || (run.outcome === "queued" && run.lease)) && !engine.owns(String(run.id))));
          if (!outstanding) return;
          checking = true;
          void engine.reconcile().catch((error) => ctx.logger?.warn?.(`[dsh-kanban-master] reconciliation failed: ${String(error)}`))
            .finally(() => { checking = false; });
        }, 10_000);
        recoveryTimer.unref?.();
      })().catch((error) => ctx.logger?.warn?.(`[dsh-kanban-master] execution recovery failed: ${String(error)}`));
    } catch { ctx.logger?.warn?.("[dsh-kanban-master] execution engine wiring failed"); }
  });

  ctx.inject?.(["connection", "webServer"], (webCtx) => {
    const webServer = webCtx.webServer;
    if (webServer === undefined || typeof webServer.register !== "function") return;
    for (const route of createTaskCenterRoutes({ service, connection: webCtx.connection, workspaces: () => activeWorkspaces?.list() ?? undefined, compat: false })) {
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
