/** INT-313 error classification, bounded backoff and continuation budgets. */
import { randomUUID } from "node:crypto";
import type { TaskV3 } from "../shared/task-v3.js";

export type ErrorCategory = "transient" | "network" | "context" | "infrastructure" | "config_permission" | "user_cancel" | "no_progress" | "unknown";
export interface RetryPolicy { maxTransientRetries: number; backoffMs: number[]; jitterRatio: number; maxAutoContinuations: number; noProgressLimit: number }
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxTransientRetries: 3, backoffMs: [30_000, 120_000, 600_000], jitterRatio: 0.2, maxAutoContinuations: 5, noProgressLimit: 3,
};
export interface RetryBudgets { transientRetries: number; networkRetries: number; continuationRound: number; noProgressStreak: number }
export type RetryAction = "retry_transient" | "continue" | "wait_human" | "stop";
export interface RetryDecision {
  category: ErrorCategory; action: RetryAction; delayMs?: number; nextRetryAt?: number;
  waitingForHuman?: boolean; waitingReason?: string; suggestion?: string;
}

export const MISSING_MODEL_MESSAGE = "未获取到 DSH 默认模型。请在 DSH 选择默认模型，或在「维护 → 统一设置」填写 provider/model 后重试。";
const missingModel = /has no provider\/model|未获取到 DSH 默认模型/i;

export function classifyError(input: unknown): ErrorCategory {
  const text = typeof input === "string" ? input : `${(input as any)?.message ?? ""} ${(input as any)?.code ?? ""} ${(input as any)?.status ?? ""}`;
  if (/user\s*cancel|cancelled by user|aborted by user|explicit cancel|用户取消|已取消|stop requested/i.test(text)) return "user_cancel";
  if (missingModel.test(text) || /NO_ADAPTER|no adapter registered for provider|MISSING_CREDENTIAL|no API key/i.test(text)) return "config_permission";
  if (/permission denied|unauthori[sz]ed|forbidden|\b401\b|\b403\b|auth(?:entication)? failed|invalid api key|preset.*(?:invalid|corrupt|missing)|model.*(?:not found|unavailable)|workspace.*missing|配置|权限/i.test(text)) return "config_permission";
  if (/no[ -]?progress|no progress|无进展|same error|repeated.*error|identical.*(?:error|failure)/i.test(text)) return "no_progress";
  if (/context (?:length|window|overflow)|context_length_exceeded|context.*exceed|max[ -]?tokens|maxGoalRounds|goal round|step limit|too many steps|上下文|轮次/i.test(text)) return "context";
  if (/host restart|host crashed|worker lost|storage (?:write|failure)|\bENOSPC\b|\bEIO\b|host shut down/i.test(text)) return "infrastructure";
  if (/getaddrinfo|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ENETDOWN|EHOSTDOWN|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|dns (?:lookup|resolution) (?:fail|error)|network (?:is )?(?:unreachable|down|offline)/i.test(text)) return "network";
  if (/429|rate[ -]?limit|too many requests|timeout|timed out|ETIMEDOUT|\b5\d\d\b|connection reset|ECONNRESET|stream.*(?:interrupted|closed)|empty response|tool.*timeout|overloaded|503|AMBIGUOUS_DELIVERY|websocket delivery uncertain|delivery uncertain.*retry|goal disarmed(?: before completion)?|瞬态/i.test(text)) return "transient";
  return "unknown";
}

export function readRetryBudgets(task: TaskV3): RetryBudgets {
  const state = ((task as any).retryState ?? {}) as Record<string, unknown>;
  const executions = (task.executions ?? []) as any[];
  const computedTransient = executions.filter((execution) => ["failed", "interrupted"].includes(execution?.outcome) && ["transient", "infrastructure"].includes(execution?.errorCategory)).length;
  const computedNetwork = executions.filter((execution) => ["failed", "interrupted"].includes(execution?.outcome) && execution?.errorCategory === "network").length;
  const computedContinuation = Math.max(0, ...executions.map((execution) => Number(execution?.continuationRound) || 0));
  return {
    transientRetries: Number.isInteger(state?.transientRetries as number) ? state.transientRetries as number : computedTransient,
    networkRetries: Number.isInteger(state?.networkRetries as number) ? state.networkRetries as number : computedNetwork,
    continuationRound: Math.max(computedContinuation, Number.isInteger(state?.continuationRound as number) ? state.continuationRound as number : 0),
    noProgressStreak: Number.isInteger(state?.noProgressStreak as number) ? state.noProgressStreak as number : 0,
  };
}

export function planRetry(task: TaskV3, error: unknown, options: { policy?: Partial<RetryPolicy>; now?: number; random?: () => number } = {}): RetryDecision {
  const policy = { ...DEFAULT_RETRY_POLICY, ...(options.policy ?? {}) };
  const now = options.now ?? Date.now();
  const category = classifyError(error);
  const budgets = readRetryBudgets(task);
  const human = (reason: string, suggestion: string): RetryDecision => ({ category, action: "wait_human", waitingForHuman: true, waitingReason: reason, suggestion });
  if (category === "user_cancel") return { category, action: "stop", waitingForHuman: false };
  if (missingModel.test(String(error))) return human(MISSING_MODEL_MESSAGE, "选择模型后重试。");
  if (category === "config_permission") return human(`配置/权限错误：${String(error).slice(0, 300)}`, "修复模型/preset/workspace/认证配置后再继续。");
  if (category === "network") {
    const base = policy.backoffMs[Math.min(budgets.networkRetries, policy.backoffMs.length - 1)];
    const jitter = policy.jitterRatio === 0 ? 0 : (options.random?.() ?? 0.5) * 2 * policy.jitterRatio - policy.jitterRatio;
    const delayMs = Math.max(0, Math.round(base * (1 + jitter)));
    return { category, action: "retry_transient", delayMs, nextRetryAt: now + delayMs };
  }
  if (category === "transient" || category === "infrastructure") {
    if (budgets.transientRetries >= policy.maxTransientRetries) return human(`瞬态重试已用尽（${budgets.transientRetries}/${policy.maxTransientRetries}）：${String(error).slice(0, 300)}`, "等待服务恢复后选择「立即继续」或重置重试预算。");
    const base = policy.backoffMs[Math.min(budgets.transientRetries, policy.backoffMs.length - 1)];
    const jitter = policy.jitterRatio === 0 ? 0 : (options.random?.() ?? 0.5) * 2 * policy.jitterRatio - policy.jitterRatio;
    const delayMs = Math.max(0, Math.round(base * (1 + jitter)));
    return { category, action: "retry_transient", delayMs, nextRetryAt: now + delayMs };
  }
  if (category === "context") {
    if (budgets.continuationRound >= policy.maxAutoContinuations) return human(`自动续跑轮次已达上限（${budgets.continuationRound}/${policy.maxAutoContinuations}）：上下文/轮次仍不足`, "压缩上下文或选择新会话重开；可点「继续并重置预算」。");
    return { category, action: "continue", delayMs: 0, nextRetryAt: now };
  }
  if (category === "no_progress") {
    if (budgets.noProgressStreak >= policy.noProgressLimit) return human(`连续无进展 ${budgets.noProgressStreak} 次`, "附最后进展与错误，人工给出下一步后再继续。");
    return { category, action: "continue", delayMs: 0, nextRetryAt: now };
  }
  return human(`无法自动分类的错误：${String(error).slice(0, 300)}`, "请人工检查错误并继续或更正。");
}

function pushHistory(task: any, at: number, kind: string, note: string): void {
  task.history = [...(task.history ?? []), { kind, by: "system", at, note }];
}
function pushSystemComment(task: any, at: number, body: string): void {
  task.comments = [...(task.comments ?? []), { id: `sys-${randomUUID().slice(0, 8)}`, body, author: { kind: "system" }, createdAt: at }];
}

/** Apply a decision to a ledger draft, persisting budgets and an audit trail. */
export function applyRetryDecision(task: any, decision: RetryDecision, now: number, error?: unknown): void {
  const budgets = readRetryBudgets(task);
  const state = { ...(task.retryState && typeof task.retryState === "object" ? task.retryState : {}), ...budgets };
  const last = [...(task.executions ?? [])].reverse().find(Boolean) as any;
  if (last) { last.errorCategory = decision.category; if (error !== undefined) last.lastError = String(error).slice(0, 500); }
  if (decision.action === "retry_transient") {
    if (decision.category === "network") state.networkRetries = budgets.networkRetries + 1;
    else state.transientRetries = budgets.transientRetries + 1;
    if (last) last.nextRetryAt = decision.nextRetryAt;
    const retries = decision.category === "network" ? state.networkRetries : state.transientRetries;
    const progressLabel = decision.category === "network" ? `${retries} (waiting for network)` : `${retries}/${DEFAULT_RETRY_POLICY.maxTransientRetries}`;
    pushHistory(task, now, "retry_scheduled", `${decision.category} retry ${progressLabel} at ${decision.nextRetryAt}`);
    pushSystemComment(task, now, `[system] retry scheduled (${decision.category}) at ${new Date(decision.nextRetryAt ?? now).toISOString()}`);
    task.waitingForHuman = false;
  } else if (decision.action === "continue") {
    state.continuationRound = budgets.continuationRound + 1;
    if (decision.category === "no_progress") state.noProgressStreak = budgets.noProgressStreak + 1;
    pushHistory(task, now, "continuation_planned", `${decision.category} continuation ${state.continuationRound}/${DEFAULT_RETRY_POLICY.maxAutoContinuations}`);
    task.waitingForHuman = false;
  } else if (decision.action === "wait_human") {
    task.waitingForHuman = true; task.waitingReason = decision.waitingReason ?? "retry budget exhausted";
    pushHistory(task, now, "retry_exhausted", `${decision.category}: ${decision.waitingReason ?? ""}`);
    pushSystemComment(task, now, `[system] retry escalated to human (${decision.category}): ${decision.waitingReason ?? ""}`);
    if (last) delete last.nextRetryAt;
  } else {
    pushHistory(task, now, "retry_stopped", decision.category);
  }
  task.retryState = state;
  task.updatedAt = now;
}

/** "继续并重置预算": explicit human action; clears counters, waitingForHuman and nextRetryAt. */
export function resetRetryBudget(task: any, now: number): void {
  task.retryState = { ...(task.retryState && typeof task.retryState === "object" ? task.retryState : {}), transientRetries: 0, networkRetries: 0, continuationRound: 0, noProgressStreak: 0, lastResetAt: now };
  task.waitingForHuman = false;
  for (const execution of task.executions ?? []) delete execution.nextRetryAt;
  pushHistory(task, now, "retry_budget_reset", "human reset retry/continuation budgets");
}
