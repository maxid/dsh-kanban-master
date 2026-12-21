/** INT-316: ExecutionBackend backed by the real DSH `ctx.agents` service. */
import { randomUUID } from "node:crypto";
/** A completed turn is not a completed goal: the driver may still be between rounds. */
export async function waitForGoalCompletion(agent, goals, options = {}) {
    const pollMs = Math.max(1, options.pollMs ?? 100);
    const idleGraceMs = Math.max(pollMs * 2, options.idleGraceMs ?? 10_000);
    let lastSignature = "";
    let stableSince = 0;
    for (;;) {
        await agent.whenIdle();
        if (options.cancelled?.())
            return { ok: false, error: "user cancelled" };
        const goal = goals.get?.(agent);
        if (goal === undefined)
            return { ok: false, error: "goal missing or cleared" };
        if (options.goalId && options.goalId !== goal.id)
            return { ok: false, error: "goal replaced" };
        if (goal.phase === "complete")
            return { ok: true };
        if (goal.phase === "blocked") {
            const reason = goal.blockedReason;
            const limit = reason?.code === "round-limit" ? " (maxGoalRounds exhausted)" : "";
            return { ok: false, error: `goal blocked${reason?.code ? `: ${reason.code}` : ""}${limit}${reason?.message ? ` — ${reason.message}` : ""}` };
        }
        if (goal.phase !== "active")
            return { ok: false, error: `goal ${String(goal.phase ?? "inactive")}` };
        if (goal.activation === "disarmed")
            return { ok: false, error: "goal disarmed before completion" };
        const signature = `${goal.id ?? ""}:${goal.revision ?? ""}:${goal.roundsStarted ?? ""}`;
        if (signature !== lastSignature) {
            lastSignature = signature;
            stableSince = Date.now();
        }
        else if (Date.now() - stableSince >= idleGraceMs) {
            return { ok: false, error: goal.roundsStarted ? "goal made no progress while idle" : "goal driver did not start" };
        }
        await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
}
async function openAgent(options, request) {
    const { agents, getService } = options;
    const { task, resumeSessionId } = request;
    const cwd = options.cwdForTask?.(task) ?? task.workspacePath;
    const model = task.model ?? getService?.("agentDefaultModel")?.currentSelection();
    const presets = getService?.("agentPresets");
    const presetId = task.presetId || undefined;
    const agentPreset = presets ? (await presets.resolve(presetId)).id : presetId;
    const agentOptions = model ? {
        provider: model.provider, model: model.model,
        ...(model.reasoningEffort ? { reasoningEffort: model.reasoningEffort } : {}),
    } : undefined;
    const settings = {
        ...(agentOptions && { agentOptions }),
        // meta only records a preset name. The scoped tools/persona need mounting on every new agent.
        ...(presets && agentPreset && { setup: async (ctx) => { await presets.mount(ctx, agentPreset); } }),
    };
    if (resumeSessionId) {
        const compatible = (agent) => {
            const header = agent.session?.header;
            return !header || (header.cwd === cwd && header.agentPreset === agentPreset);
        };
        let resumed;
        try {
            resumed = await agents.resume({
                resumeSessionId, ...settings,
                async setup(ctx, agent) {
                    // DSH can release restored inbox items immediately after setup publishes the agent.
                    if (!compatible(agent))
                        throw new Error("DSH session workspace or preset changed");
                    await settings.setup?.(ctx);
                },
            });
        }
        catch { /* unavailable persisted session: create a fresh agent with the handoff prompt */ }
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
export function completionFromSessionEvents(events) {
    const end = events.findLast((event) => event?.type === "turn/end");
    if (end === undefined)
        return { ok: false, error: "no turn/end event recorded after execution" };
    const reason = end?.data?.reason;
    if (reason?.kind === "completed")
        return { ok: true };
    if (reason?.kind === "error") {
        const failure = reason.error ?? {};
        return { ok: false, error: `${failure.code ?? "error"}: ${failure.message ?? "agent turn failed"}` };
    }
    if (reason?.kind === "max-tokens")
        return { ok: false, error: "max-tokens: agent turn ended at the token limit" };
    if (reason?.kind === "aborted") {
        const cause = reason.reason ?? {};
        if (cause.kind === "user")
            return { ok: false, error: "user cancelled" };
        if (cause.kind === "disposed")
            return { ok: false, error: "agent disposed" };
        return { ok: false, error: `aborted: ${cause.kind ?? "unknown"}${cause.reason ? ` (${cause.reason})` : ""}` };
    }
    return { ok: false, error: `turn ended without completion: ${reason?.kind ?? "unknown"}` };
}
export function createDshExecutionBackend(options) {
    const { agents } = options;
    return {
        async start(request) {
            const { handle, resumed, model } = await openAgent(options, request);
            const agent = handle.agent;
            let goals;
            let goal;
            let fromSeq;
            try {
                if (!agent?.id)
                    throw new Error("DSH agent handle has no session id");
                if (agent.status === "running")
                    throw new Error("DSH session is busy");
                if (request.task.permission && options.applyPermission)
                    await options.applyPermission(agent.id, request.task.permission);
                try {
                    await options.attachSession?.(request.task, agent.id);
                }
                catch { /* the task still links to the session by ID */ }
                // On resume the recorded route takes precedence over agentOptions. Only
                // an explicitly selected execution model should override that history.
                if (resumed && request.task.model && model)
                    agent.model?.select(model);
                fromSeq = agent.session?.seq ?? (resumed ? agent.session?.snapshotEvents?.().length : 0) ?? 0;
                goals = typeof options.goals === "function" ? options.goals() : options.goals;
                if (typeof goals?.get === "function" && typeof goals.create === "function") {
                    const existing = goals.get(agent);
                    if (existing !== undefined && existing.phase !== "complete" && typeof existing.id === "string" && typeof existing.revision === "number" && typeof goals.clear === "function") {
                        goals.clear(agent, { id: existing.id, revision: existing.revision });
                    }
                    try {
                        goal = goals.create(agent, { objective: request.prompt, maxGoalRounds: Math.max(1, Math.floor(options.goalMaxRounds ?? 20)) }) ?? goals.get(agent);
                    }
                    catch (error) {
                        // Never submit a second prompt if creation committed before a listener failed.
                        if (goals.get(agent)?.activation === "armed")
                            throw error;
                    }
                }
                if (!goal) {
                    agent.followup({ id: randomUUID(), role: "user", content: [{ type: "text", text: request.prompt }], source: { kind: "user" } });
                }
            }
            catch (error) {
                try {
                    await handle.dispose?.();
                }
                catch { /* preserve startup error */ }
                throw error;
            }
            let cancelled = false;
            const completion = (async () => {
                try {
                    const outcome = goal && goals ? await waitForGoalCompletion(agent, goals, {
                        goalId: goal.id, pollMs: options.goalPollMs, idleGraceMs: options.goalIdleGraceMs, cancelled: () => cancelled,
                    }) : await agent.whenIdle();
                    const events = await agent.session?.readEvents?.(fromSeq) ?? agent.session?.snapshotEvents?.(fromSeq) ?? [];
                    if (cancelled)
                        return { ok: false, error: "user cancelled" };
                    // Goal completion can be recorded mid-turn, before a subsequent provider failure.
                    const failed = events.find((event) => event?.type === "turn/end" && event.data?.reason?.kind !== "completed");
                    if (failed)
                        return completionFromSessionEvents([failed]);
                    return outcome ?? completionFromSessionEvents(events);
                }
                catch (error) {
                    return { ok: false, error: error instanceof Error ? error.message : String(error) };
                }
                finally {
                    try {
                        await handle.dispose?.();
                    }
                    catch { /* completion is already known */ }
                }
            })();
            return {
                sessionId: agent.id,
                completion,
                cancel: () => {
                    if (cancelled)
                        return;
                    cancelled = true;
                    // Agent.cancel is a no-op at idle. Revoke continuation before the next round can wake.
                    try {
                        if (goal && goals?.get?.(agent)?.id === goal.id)
                            goals?.disarm?.(agent);
                    }
                    finally {
                        agent.cancel?.({ kind: "user" });
                    }
                },
            };
        },
        isAlive(sessionId) { return agents.get(sessionId) !== undefined; },
    };
}
//# sourceMappingURL=dsh-execution-backend.js.map