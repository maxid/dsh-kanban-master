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
export interface DshExecutionBackendOptions {
  agents: DshAgentsLike;
  newSessionId?: () => string;
  cwdForTask?: (task: ExecutionStartRequest["task"]) => string | undefined;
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
      try {
        agent.followup({ content: [{ type: "text", text: request.prompt }], source: { kind: "user" } });
      } catch (error) {
        try { await handle.dispose?.(); } catch { /* best effort */ }
        throw error;
      }
      const completion = (async (): Promise<ExecutionCompletion> => {
        try {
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
