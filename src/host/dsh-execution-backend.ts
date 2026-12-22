/** INT-316: ExecutionBackend backed by the real DSH `ctx.agents` service. */
import { randomUUID } from "node:crypto";
import type { ExecutionBackend, ExecutionCompletion, ExecutionHandle, ExecutionStartRequest } from "./execution.js";
import { normalizeTaskModel, type TaskModelRef } from "../shared/task-v3.js";
import { MISSING_MODEL_MESSAGE } from "./retry-policy.js";

interface DshPresetsLike {
  resolve(id?: string): Promise<{ id: string }>;
  mount(ctx: unknown, id: string): Promise<unknown>;
}

export interface DshAgentLike {
  id: string;
  status?: "idle" | "running";
  model?: { current?(): TaskModelRef | undefined; select?(model: TaskModelRef): void };
  inject?(message: { id: string; role: "user"; content: { type: "text"; text: string }[]; source: { kind: "dsh-kanban-master" } }): void;
  followup(message: { id: string; role: "user"; content: { type: "text"; text: string }[]; source: { kind: "user" } }): void;
  whenIdle(): Promise<void>;
  cancel?(cause: { kind: "user" }, options?: { keepInbox?: boolean }): void;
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
  objective?: string;
  activation?: "armed" | "disarmed"; roundsStarted?: number; maxGoalRounds?: number;
  blockedReason?: { code?: string; message?: string };
}
export interface DshGoalsLike {
  create(agent: DshAgentLike, request: { objective: string; maxGoalRounds?: number }): DshGoalViewLike;
  get?(agent: DshAgentLike): DshGoalViewLike | undefined;
  pause?(agent: DshAgentLike, ref: { id: string; revision: number }): DshGoalViewLike;
  resume?(agent: DshAgentLike, ref: { id: string; revision: number }): DshGoalViewLike;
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
  isArchived?: (sessionId: string) => boolean;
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

/** User stop pauses the durable goal (so the session can be resumed) before aborting its live turn. */
function pauseGoalForStop(goals: DshGoalsLike | undefined, agent: DshAgentLike, expectedGoalId?: string): void {
  if (goals === undefined) return;
  try {
    const current = goals.get?.(agent);
    if (current === undefined || typeof current.id !== "string" || typeof current.revision !== "number") return;
    if (expectedGoalId !== undefined && current.id !== expectedGoalId) return;
    if (current.phase === "active" && typeof goals.pause === "function") {
      goals.pause(agent, { id: current.id, revision: current.revision });
      return;
    }
    goals.disarm?.(agent);
  } catch {
    try { goals.disarm?.(agent); } catch { /* best effort: cancellation still aborts the turn */ }
  }
}

function missingSession(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "SessionPersistenceNotFoundError"
    || /^session(?: "[^"]+")? (?:is )?(?:gone|not found|missing|deleted|does not exist)\.?$/i.test(error.message);
}

async function openAgent(options: DshExecutionBackendOptions, request: ExecutionStartRequest) {
  const { agents, getService } = options;
  const { task, resumeSessionId } = request;
  const cwd = options.cwdForTask?.(task) ?? task.workspacePath;
  const agentOptions = normalizeTaskModel(task.model) ?? normalizeTaskModel(
    (getService?.("agentDefaultModel") as { currentSelection?(): TaskModelRef | undefined } | undefined)?.currentSelection?.(),
  );
  const presets = getService?.("agentPresets") as DshPresetsLike | undefined;
  const presetId = task.presetId || undefined;
  const agentPreset = presets ? (await presets.resolve(presetId)).id : presetId;
  const settings = {
    ...(agentOptions && { agentOptions }),
    // meta only records a preset name. The scoped tools/persona need mounting on every new agent.
    ...(presets && agentPreset && { setup: async (ctx: unknown) => { await presets.mount(ctx, agentPreset); } }),
  };
  if (resumeSessionId && !options.isArchived?.(resumeSessionId)) {
    const compatible = (agent: DshAgentLike) => {
      const header = agent.session?.header;
      return !header || (header.cwd === cwd && header.agentPreset === agentPreset);
    };
    // The desktop may already own the session's write handle. Borrow its agent
    // without closing it on completion, and recheck if the GUI won a restore race.
    const borrow = (): DshAgentHandleLike | undefined => {
      const agent = agents.get(resumeSessionId);
      return agent ? { agent } : undefined;
    };
    let resumed = borrow();
    if (!resumed) {
      const incompatible = new Error("DSH session workspace or preset changed");
      try {
        resumed = await agents.resume({
          resumeSessionId, ...settings,
          async setup(ctx: unknown, agent: DshAgentLike) {
            // DSH can release restored inbox items immediately after setup publishes the agent.
            if (!compatible(agent)) throw incompatible;
            await settings.setup?.(ctx);
          },
        });
      } catch (error) {
        resumed = borrow();
        if (!resumed && error !== incompatible && !missingSession(error)) throw error;
      }
    }
    if (resumed) {
      if (resumed.agent.status === "running") {
        // A restored inbox may have started work before resume() resolved.
        // Do not cancel that turn or open another session.
        const owned = resumed;
        if (owned.dispose) void owned.agent.whenIdle().finally(() => owned.dispose?.()).catch(() => {});
        throw new Error("上次执行会话仍在运行，请等待会话结束。");
      }
      if (compatible(resumed.agent)) {
        const model = agentOptions ?? normalizeTaskModel(resumed.agent.model?.current?.());
        if (model) return { handle: resumed, resumed: true, model };
        await resumed.dispose?.();
        throw new Error(MISSING_MODEL_MESSAGE);
      }
      await resumed.dispose?.();
    }
  }
  if (!agentOptions) throw new Error(MISSING_MODEL_MESSAGE);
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

/** DSH only accepts the live session object. Never rename a titled conversation on resume. */
function nameExecutionSession(options: DshExecutionBackendOptions, sessionId: string, title: string, resumed: boolean): void {
  const titles = options.getService?.("sessionTitle") as {
    get?(session: unknown): { title?: string } | undefined;
    rename(session: unknown, title: string): unknown;
  } | undefined;
  if (!titles?.rename || !title.trim()) return;
  const sessions = options.getService?.("sessions") as { get(id: string): unknown } | undefined;
  const session = sessions?.get(sessionId);
  if (!session || (resumed && (!titles.get || titles.get(session)?.title?.trim()))) return;
  titles.rename(session, title.trim());
}

/** DSH disarms a Goal on agent/error but retains its objective and admitted rounds. */
function retryPendingGoal(
  goals: DshGoalsLike, agent: DshAgentLike, existing: DshGoalViewLike,
  taskId: string, retry: NonNullable<ExecutionStartRequest["retry"]>,
): DshGoalViewLike {
  const { id, revision, phase, activation, roundsStarted, maxGoalRounds } = existing;
  // Older attempts predate goalId. Match the generated task or checkpoint line, not a title.
  const ours = retry.goalId ? id === retry.goalId : existing.objective?.split("\n").some(
    (line) => line.startsWith(`看板任务 ${taskId} · `) || line.startsWith(`任务: ${taskId} · `),
  );
  if (!ours) throw new Error("原执行目标已变更或无法确认归属，请检查会话。");
  if (activation !== "disarmed" || !id || typeof revision !== "number" || !goals.resume) {
    throw new Error("当前无法安全恢复原执行目标，请检查会话。");
  }
  if (phase !== "active" && (retry.automatic || (phase !== "paused" && phase !== "blocked"))) {
    throw new Error("原执行目标已暂停或阻塞，请检查会话后手动重试。");
  }
  if (roundsStarted !== undefined && maxGoalRounds !== undefined && roundsStarted >= maxGoalRounds) {
    throw new Error("原执行目标已达到轮次上限，请调整目标轮次后重试。");
  }
  // resume commits a revision and wakes the round driver. Never fall back to
  // create/followup on a stale revision or a failure after that commit.
  const result = goals.resume(agent, { id, revision });
  if (result?.id !== id) throw new Error("未能恢复原执行目标，请检查会话。");
  return result;
}

export function createDshExecutionBackend(options: DshExecutionBackendOptions): ExecutionBackend & { dispose(): Promise<void> } {
  const { agents } = options;
  // Finished executions keep their DSH session agent alive: disposing the
  // handle would emit session/disposed, make the desktop client drop the row
  // from the workspace sidebar, and force the next attempt to reopen it.
  // Handles are released together when the plugin's host lifetime ends.
  const ownedHandles = new Map<string, { handle: DshAgentHandleLike; dispose: () => Promise<void> | void }>();
  const retainHandle = (handle: DshAgentHandleLike): void => {
    if (handle === undefined || typeof handle.dispose !== "function" || typeof handle.agent?.id !== "string") return;
    ownedHandles.set(handle.agent.id, { handle, dispose: () => handle.dispose?.() });
  };
  const releaseHandle = async (handle: DshAgentHandleLike | undefined): Promise<void> => {
    if (handle === undefined) return;
    const id = handle.agent?.id;
    if (typeof id === "string" && ownedHandles.get(id)?.handle === handle) ownedHandles.delete(id);
    try { await handle.dispose?.(); } catch { /* preserve the startup error */ }
  };
  return {
    async start(request: ExecutionStartRequest): Promise<ExecutionHandle> {
      const { handle, resumed, model } = await openAgent(options, request);
      const agent = handle.agent;
      retainHandle(handle);
      let goals: DshGoalsLike | undefined;
      let goal: DshGoalViewLike | undefined;
      let fromSeq: number;
      try {
        if (!agent?.id) throw new Error("DSH agent handle has no session id");
        if (agent.status === "running") throw new Error("DSH session is busy");
        goals = typeof options.goals === "function" ? options.goals() : options.goals;
        // An idle desktop agent can be between rounds of somebody else's live Goal.
        const initial = resumed ? goals?.get?.(agent) : undefined;
        if (initial?.activation === "armed") {
          throw new Error("上次执行会话仍有进行中的目标，请等待目标结束。");
        }
        if (request.task.permission && options.applyPermission) await options.applyPermission(agent.id, request.task.permission);
        // DSH can replay a previous selection ahead of agentOptions. Set the
        // route before either the Goal driver or the first followup can run.
        agent.model?.select?.(model);
        if (agent.model?.current) {
          const active = normalizeTaskModel(agent.model.current());
          if (!active) throw new Error(MISSING_MODEL_MESSAGE);
          if (active.provider !== model.provider || active.model !== model.model) {
            throw new Error(`DSH 未应用模型配置 ${model.provider}/${model.model}，请检查模型后重试。`);
          }
        }
        try { await options.attachSession?.(request.task, agent.id); } catch { /* the task still links to the session by ID */ }
        try { nameExecutionSession(options, agent.id, request.task.title, resumed); } catch { /* optional title service */ }
        fromSeq = agent.session?.seq ?? (resumed ? agent.session?.snapshotEvents?.().length : 0) ?? 0;
        await request.beforeSubmit?.({ sessionId: agent.id, model, fromSeq });
        if (handle.agent.status === "running") throw new Error("DSH session is busy");
        const existing = goals?.get?.(agent);
        if (resumed && existing?.activation === "armed") throw new Error("上次执行会话仍有进行中的目标，请等待目标结束。");
        const retry = resumed ? request.retry : undefined;
        if (retry && (initial?.id !== existing?.id || initial?.revision !== existing?.revision)) {
          throw new Error("重试期间会话目标发生变化，请检查会话。");
        }
        if (retry && goals && existing && existing.phase !== "complete") {
          goal = retryPendingGoal(goals, agent, existing, request.task.id, retry);
        } else if (retry?.goalId && (!goals?.get || retry.automatic || (existing && existing.id !== retry.goalId))) {
          throw new Error("原执行目标已完成、被清除或不可用，请检查会话。");
        } else if (typeof goals?.get === "function" && typeof goals.create === "function") {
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
          // Like Taskboard, queue the plugin context without waking the driver.
          // Only the user followup below starts a turn.
          agent.inject?.({
            id: randomUUID(), role: "user", source: { kind: "dsh-kanban-master" },
            content: [{ type: "text", text: `看板任务 ${request.task.id}，执行 ${request.executionId}。请在当前工作区完成任务并提交执行报告，等待用户验收。` }],
          });
          agent.followup({ id: randomUUID(), role: "user", content: [{ type: "text", text: request.prompt }], source: { kind: "user" } });
        }
      } catch (error) {
        await releaseHandle(handle);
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
        }
      })();
      return {
        sessionId: agent.id,
        goalId: goal?.id,
        model,
        completion,
        cancel: () => {
          if (cancelled) return;
          cancelled = true;
          // Agent.cancel is a no-op at idle. Pause the goal (which revokes continuation) before the next round can wake.
          try { pauseGoalForStop(goals, agent, goal?.id); }
          finally { agent.cancel?.({ kind: "user" }, { keepInbox: true }); }
        },
      };
    },
    adopt(sessionId, fromSeq, taskTitle) {
      const agent = agents.get(sessionId);
      if (!agent) return undefined;
      if (taskTitle) {
        try { nameExecutionSession(options, sessionId, taskTitle, true); } catch { /* title is optional */ }
      }
      const goals = typeof options.goals === "function" ? options.goals() : options.goals;
      const goal = goals?.get?.(agent);
      let cancelled = false;
      return {
        sessionId,
        goalId: goal?.id,
        completion: (async () => {
          const outcome = goal && goals ? await waitForGoalCompletion(agent, goals, {
            goalId: goal.id, pollMs: options.goalPollMs, idleGraceMs: options.goalIdleGraceMs, cancelled: () => cancelled,
          }) : await agent.whenIdle();
          const events = await agent.session?.readEvents?.(fromSeq) ?? agent.session?.snapshotEvents?.(fromSeq) ?? [];
          const last = completionFromSessionEvents(events);
          return outcome && (!events.length || last.ok) ? outcome : last;
        })(),
        cancel: () => {
          cancelled = true;
          try { pauseGoalForStop(goals, agent, goal?.id); }
          finally { agent.cancel?.({ kind: "user" }, { keepInbox: true }); }
        },
      };
    },
    isAlive(sessionId: string): boolean { return agents.get(sessionId) !== undefined; },
    async dispose(): Promise<void> {
      const handles = [...ownedHandles.values()];
      ownedHandles.clear();
      await Promise.allSettled(handles.map(async ({ dispose }) => { await dispose(); }));
    },
  };
}
