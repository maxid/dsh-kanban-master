/** INT-316: ExecutionBackend backed by the real DSH `ctx.agents` service. */
import { randomUUID } from "node:crypto";
import type { ExecutionBackend, ExecutionCompletion, ExecutionHandle, ExecutionStartRequest } from "./execution.js";

export interface DshAgentLike {
  id: string;
  followup(message: any): void;
  whenIdle(): Promise<void>;
  cancel?(cause: any, options?: any): void;
  session?: { snapshotEvents(fromSeq?: any, toSeqExclusive?: any): readonly any[] };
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
  create(agent: DshAgentLike, request: { objective: string; maxGoalRounds?: number }): unknown;
  get?(agent: DshAgentLike): DshGoalViewLike | undefined;
  clear?(agent: DshAgentLike, ref: { id: string; revision: number }): unknown;
}
export interface DshExecutionBackendOptions {
  agents: DshAgentsLike;
  goals?: DshGoalsLike | (() => DshGoalsLike | undefined);
  goalMaxRounds?: number;
  goalPollMs?: number;
  goalIdleGraceMs?: number;
  newSessionId?: () => string;
  cwdForTask?: (task: ExecutionStartRequest["task"]) => string | undefined;
  /** Best-effort hook: apply the task's execution permission to the created/resumed session. */
  applyPermission?: (sessionId: string, permission: string) => void;
}

/**
 * Wait for a goal-armed session to finish. The goal-round driver queues the
 * next autonomous round when the agent is idle; keep waiting until the goal is
 * terminal (or no longer armed). Returns undefined when the caller should fall
 * back to the ordinary turn/end classification.
 */
export async function waitForGoalCompletion(
  agent: DshAgentLike, goals: DshGoalsLike, options: { pollMs?: number; idleGraceMs?: number } = {},
): Promise<ExecutionCompletion | undefined> {
  const pollMs = Math.max(1, options.pollMs ?? 100);
  const idleGraceMs = Math.max(pollMs * 2, options.idleGraceMs ?? 10_000);
  let lastSignature = "";
  let stableSince = 0;
  for (;;) {
    await agent.whenIdle();
    let goal: DshGoalViewLike | undefined;
    try { goal = goals.get?.(agent); } catch { return undefined; }
    if (goal === undefined) return undefined;
    if (goal.phase === "complete") return { ok: true };
    if (goal.phase === "blocked") {
      const reason = goal.blockedReason;
      return { ok: false, error: `goal blocked${reason?.code ? `: ${reason.code}` : ""}${reason?.message ? ` — ${reason.message}` : ""}` };
    }
    if (goal.phase !== "active") return { ok: false, error: `goal ${String(goal.phase ?? "inactive")}` };
    if (goal.activation !== undefined && goal.activation !== "armed") return undefined;
    const signature = `${goal.id ?? ""}:${goal.revision ?? ""}:${goal.roundsStarted ?? ""}`;
    if (signature !== lastSignature) { lastSignature = signature; stableSince = Date.now(); }
    else if (Date.now() - stableSince >= idleGraceMs) return undefined;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

function agentOptions(task: ExecutionStartRequest["task"]): any | undefined {
  const model: any = task.model;
  if (model && typeof model.provider === "string" && typeof model.model === "string") {
    return { agentOptions: { provider: model.provider, model: model.model, ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}) } };
  }
  return undefined;
}

/** Read the last recorded turn/end into an ExecutionCompletion. */
export function completionFromSessionEvents(events: readonly any[]): ExecutionCompletion {
  const end = [...events].reverse().find((event) => event?.type === "turn/end");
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
  const newSessionId = options.newSessionId ?? (() => randomUUID());
  return {
    async start(request: ExecutionStartRequest): Promise<ExecutionHandle> {
      const modelOptions = agentOptions(request.task);
      let handle: DshAgentHandleLike | undefined;
      if (typeof request.resumeSessionId === "string" && request.resumeSessionId.length > 0) {
        try { handle = await agents.resume({ resumeSessionId: request.resumeSessionId, ...(modelOptions ?? {}) }); }
        catch { handle = undefined; /* session unavailable: fall through to a new session (INT-312 handoff) */ }
      }
      if (handle === undefined) {
        const cwd = options.cwdForTask?.(request.task) ?? (request.task as any).workspacePath;
        handle = await agents.create({
          sessionId: newSessionId(),
          ...(cwd ? { meta: { cwd } } : {}),
          ...(modelOptions ?? {}),
          ...(request.task.presetId ? { meta: { ...(cwd ? { cwd } : {}), agentPreset: request.task.presetId } } : {}),
        });
      }
      const agent = handle.agent;
      const createdAt = agent?.id;
      if (typeof createdAt !== "string" || createdAt.length === 0) throw new Error("DSH agent handle has no session id");
      if (typeof request.task.permission === "string" && options.applyPermission !== undefined) {
        try { options.applyPermission(createdAt, request.task.permission); } catch { /* permission hook is best effort */ }
      }
      const goals = typeof options.goals === "function" ? options.goals() : options.goals;
      let goalStarted = false;
      if (goals !== undefined && typeof goals.create === "function") {
        try {
          const existing = goals.get?.(agent);
          if (existing !== undefined && existing.phase !== "complete" && typeof existing.id === "string" && typeof existing.revision === "number" && typeof goals.clear === "function") {
            goals.clear(agent, { id: existing.id, revision: existing.revision });
          }
          goals.create(agent, { objective: request.prompt, maxGoalRounds: Math.max(1, Math.floor(options.goalMaxRounds ?? 20)) });
          goalStarted = true;
        } catch { goalStarted = false; /* keep ordinary followup path when goal creation is unavailable/rejected */ }
      }
      if (!goalStarted) {
        try {
          agent.followup({ content: [{ type: "text", text: request.prompt }], source: { kind: "user" } });
        } catch (error) {
          try { await handle.dispose?.(); } catch { /* best effort */ }
          throw error;
        }
      }
      const completion = (async (): Promise<ExecutionCompletion> => {
        try {
          if (goalStarted && goals !== undefined) {
            const goalOutcome = await waitForGoalCompletion(agent, goals, {
              pollMs: options.goalPollMs, idleGraceMs: options.goalIdleGraceMs,
            });
            if (goalOutcome !== undefined) return goalOutcome;
          }
          await agent.whenIdle();
          return completionFromSessionEvents(agent.session?.snapshotEvents?.() ?? []);
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        } finally {
          try { await handle?.dispose?.(); } catch { /* completion is already known */ }
        }
      })();
      return {
        sessionId: agent.id,
        completion,
        cancel: () => { agent.cancel?.({ kind: "user" }); },
      };
    },
    isAlive(sessionId: string): boolean { return agents.get(sessionId) !== undefined; },
  };
}
