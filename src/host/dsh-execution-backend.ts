/** INT-316: ExecutionBackend backed by the real DSH `ctx.agents` service. */
import { randomUUID } from "node:crypto";
import type { ExecutionBackend, ExecutionCompletion, ExecutionHandle, ExecutionStartRequest } from "./execution.js";
import type { TaskModelRef } from "../shared/task-v3.js";

interface DshPresetsLike {
  resolve(id?: string): Promise<{ id: string }>;
  mount(ctx: unknown, id: string): Promise<unknown>;
}

export interface DshAgentLike {
  id: string;
  status?: "idle" | "running";
  model?: { select(model: TaskModelRef): void };
  followup(message: { id: string; role: "user"; content: { type: "text"; text: string }[]; source: { kind: "user" } }): void;
  whenIdle(): Promise<void>;
  cancel?(cause: { kind: "user" }): void;
  session?: {
    readonly seq?: number;
    readonly header?: { cwd?: string; agentPreset?: string };
    readEvents?(fromSeq?: number): Promise<readonly any[]>;
    snapshotEvents?(fromSeq?: number): readonly any[];
  };
}
export interface DshAgentHandleLike { agent: DshAgentLike; dispose?: () => Promise<void> }
export interface DshAgentsLike {
  create(options: any): Promise<DshAgentHandleLike>;
  resume(options: any): Promise<DshAgentHandleLike>;
  get(id: string): DshAgentLike | undefined;
  list?(): DshAgentLike[];
}
export interface DshGoalViewLike {
  id?: string; revision?: number; phase?: "active" | "paused" | "blocked" | "complete" | string;
  activation?: "armed" | "disarmed"; roundsStarted?: number; maxGoalRounds?: number;
  blockedReason?: { code?: string; message?: string };
}
export interface DshGoalsLike {
  create(agent: DshAgentLike, request: { objective: string; maxGoalRounds?: number }): DshGoalViewLike;
  get?(agent: DshAgentLike): DshGoalViewLike | undefined;
  clear?(agent: DshAgentLike, ref: { id: string; revision: number }): unknown;
  disarm?(agent: DshAgentLike): unknown;
}
export interface DshExecutionBackendOptions {
  agents: DshAgentsLike;
  /** Resolve optional Cordis services from the injecting context at dispatch time. */
  getService?: (name: string) => unknown;
  goals?: DshGoalsLike | (() => DshGoalsLike | undefined);
  goalMaxRounds?: number;
  goalPollMs?: number;
  goalIdleGraceMs?: number;
  newSessionId?: () => string;
  cwdForTask?: (task: ExecutionStartRequest["task"]) => string | undefined;
  /** Apply the permission before dispatch. A rejected policy must not start work. */
  applyPermission?: (sessionId: string, permission: string) => void | Promise<void>;
  attachSession?: (task: ExecutionStartRequest["task"], sessionId: string) => Promise<void>;
}

/** A completed turn is not a completed goal: the driver may still be between rounds. */
export async function waitForGoalCompletion(
  agent: DshAgentLike, goals: DshGoalsLike,
  options: { pollMs?: number; idleGraceMs?: number; goalId?: string; cancelled?: () => boolean } = {},
): Promise<ExecutionCompletion> {
  const pollMs = Math.max(1, options.pollMs ?? 100);
  const idleGraceMs = Math.max(pollMs * 2, options.idleGraceMs ?? 10_000);
  let lastSignature = "";
  let stableSince = 0;
  for (;;) {
    await agent.whenIdle();
    if (options.cancelled?.()) return { ok: false, error: "user cancelled" };
    const goal = goals.get?.(agent);
    if (goal === undefined) return { ok: false, error: "goal missing or cleared" };
    if (options.goalId && options.goalId !== goal.id) return { ok: false, error: "goal replaced" };
    if (goal.phase === "complete") return { ok: true };
    if (goal.phase === "blocked") {
      const reason = goal.blockedReason;
      const limit = reason?.code === "round-limit" ? " (maxGoalRounds exhausted)" : "";
      return { ok: false, error: `goal blocked${reason?.code ? `: ${reason.code}` : ""}${limit}${reason?.message ? ` — ${reason.message}` : ""}` };
    }
    if (goal.phase !== "active") return { ok: false, error: `goal ${String(goal.phase ?? "inactive")}` };
    if (goal.activation === "disarmed") return { ok: false, error: "goal disarmed before completion" };
    const signature = `${goal.id ?? ""}:${goal.revision ?? ""}:${goal.roundsStarted ?? ""}`;
    if (signature !== lastSignature) { lastSignature = signature; stableSince = Date.now(); }
    else if (Date.now() - stableSince >= idleGraceMs) {
      return { ok: false, error: goal.roundsStarted ? "goal made no progress while idle" : "goal driver did not start" };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

async function openAgent(options: DshExecutionBackendOptions, request: ExecutionStartRequest) {
  const { agents, getService } = options;
  const { task, resumeSessionId } = request;
  const cwd = options.cwdForTask?.(task) ?? task.workspacePath;
  const model = task.model ?? (getService?.("agentDefaultModel") as { currentSelection(): TaskModelRef } | undefined)?.currentSelection();
  const presets = getService?.("agentPresets") as DshPresetsLike | undefined;
  const presetId = task.presetId || undefined;
  const agentPreset = presets ? (await presets.resolve(presetId)).id : presetId;
  const agentOptions = model ? {
    provider: model.provider, model: model.model,
    ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}),
  } : undefined;
  const settings = {
    ...(agentOptions && { agentOptions }),
    // meta only records a preset name. The scoped tools/persona need mounting on every new agent.
    ...(presets && agentPreset && { setup: async (ctx: unknown) => { await presets.mount(ctx, agentPreset); } }),
  };
  if (resumeSessionId) {
    const compatible = (agent: DshAgentLike) => {
      const header = agent.session?.header;
      return !header || (header.cwd === cwd && header.agentPreset === agentPreset);
    };
    let resumed: DshAgentHandleLike | undefined;
    try {
      resumed = await agents.resume({
        resumeSessionId, ...settings,
        async setup(ctx: unknown, agent: DshAgentLike) {
          // DSH can release restored inbox items immediately after setup publishes the agent.
          if (!compatible(agent)) throw new Error("DSH session workspace or preset changed");
          await settings.setup?.(ctx);
        },
      });
    } catch { /* unavailable persisted session: create a fresh agent with the handoff prompt */ }
    if (resumed) {
      if (resumed.agent.status !== "running" && compatible(resumed.agent)) {
        return { handle: resumed, resumed: true, model: agentOptions };
      }
      await resumed.dispose?.();
    }
  }
  const handle = await agents.create({
    sessionId: options.newSessionId?.() ?? randomUUID(),
    ...((cwd || agentPreset) && { meta: { ...(cwd && { cwd }), ...(agentPreset && { agentPreset }) } }),
    ...settings,
  });
  return { handle, resumed: false, model: agentOptions };
}

/** Read the last recorded turn/end into an ExecutionCompletion. */
export function completionFromSessionEvents(events: readonly any[]): ExecutionCompletion {
  const end = events.findLast((event) => event?.type === "turn/end");
  if (end === undefined) return { ok: false, error: "no turn/end event recorded after execution" };
  const reason = end?.data?.reason;
  if (reason?.kind === "completed") return { ok: true };
  if (reason?.kind === "error") {
    const failure = reason.error ?? {};
    return { ok: false, error: `${failure.code ?? "error"}: ${failure.message ?? "agent turn failed"}` };
  }
  if (reason?.kind === "max-tokens") return { ok: false, error: "max-tokens: agent turn ended at the token limit" };
  if (reason?.kind === "aborted") {
    const cause = reason.reason ?? {};
    if (cause.kind === "user") return { ok: false, error: "user cancelled" };
    if (cause.kind === "disposed") return { ok: false, error: "agent disposed" };
    return { ok: false, error: `aborted: ${cause.kind ?? "unknown"}${cause.reason ? ` (${cause.reason})` : ""}` };
  }
  return { ok: false, error: `turn ended without completion: ${reason?.kind ?? "unknown"}` };
}

export function createDshExecutionBackend(options: DshExecutionBackendOptions): ExecutionBackend {
  const { agents } = options;
  return {
    async start(request: ExecutionStartRequest): Promise<ExecutionHandle> {
      const { handle, resumed, model } = await openAgent(options, request);
      const agent = handle.agent;
      let goals: DshGoalsLike | undefined;
      let goal: DshGoalViewLike | undefined;
      let fromSeq: number;
      try {
        if (!agent?.id) throw new Error("DSH agent handle has no session id");
        if (agent.status === "running") throw new Error("DSH session is busy");
        if (request.task.permission && options.applyPermission) await options.applyPermission(agent.id, request.task.permission);
        try { await options.attachSession?.(request.task, agent.id); } catch { /* the task still links to the session by ID */ }
        // On resume the recorded route takes precedence over agentOptions. Only
        // an explicitly selected execution model should override that history.
        if (resumed && request.task.model && model) agent.model?.select(model);
        fromSeq = agent.session?.seq ?? (resumed ? agent.session?.snapshotEvents?.().length : 0) ?? 0;
        goals = typeof options.goals === "function" ? options.goals() : options.goals;
        if (typeof goals?.get === "function" && typeof goals.create === "function") {
          const existing = goals.get(agent);
          if (existing !== undefined && existing.phase !== "complete" && typeof existing.id === "string" && typeof existing.revision === "number" && typeof goals.clear === "function") {
            goals.clear(agent, { id: existing.id, revision: existing.revision });
          }
          try {
            goal = goals.create(agent, { objective: request.prompt, maxGoalRounds: Math.max(1, Math.floor(options.goalMaxRounds ?? 20)) }) ?? goals.get(agent);
          } catch (error) {
            // Never submit a second prompt if creation committed before a listener failed.
            if (goals.get(agent)?.activation === "armed") throw error;
          }
        }
        if (!goal) {
          agent.followup({ id: randomUUID(), role: "user", content: [{ type: "text", text: request.prompt }], source: { kind: "user" } });
        }
      } catch (error) {
        try { await handle.dispose?.(); } catch { /* preserve startup error */ }
        throw error;
      }
      let cancelled = false;
      const completion = (async (): Promise<ExecutionCompletion> => {
        try {
          const outcome = goal && goals ? await waitForGoalCompletion(agent, goals, {
            goalId: goal.id, pollMs: options.goalPollMs, idleGraceMs: options.goalIdleGraceMs, cancelled: () => cancelled,
          }) : await agent.whenIdle();
          const events = await agent.session?.readEvents?.(fromSeq) ?? agent.session?.snapshotEvents?.(fromSeq) ?? [];
          if (cancelled) return { ok: false, error: "user cancelled" };
          // Goal completion can be recorded mid-turn, before a subsequent provider failure.
          const failed = events.find((event) => event?.type === "turn/end" && event.data?.reason?.kind !== "completed");
          if (failed) return completionFromSessionEvents([failed]);
          return outcome ?? completionFromSessionEvents(events);
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        } finally {
          try { await handle.dispose?.(); } catch { /* completion is already known */ }
        }
      })();
      return {
        sessionId: agent.id,
        completion,
        cancel: () => {
          if (cancelled) return;
          cancelled = true;
          // Agent.cancel is a no-op at idle. Revoke continuation before the next round can wake.
          try {
            if (goal && goals?.get?.(agent)?.id === goal.id) goals?.disarm?.(agent);
          } finally { agent.cancel?.({ kind: "user" }); }
        },
      };
    },
    isAlive(sessionId: string): boolean { return agents.get(sessionId) !== undefined; },
  };
}
