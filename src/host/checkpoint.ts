/** INT-312 deterministic checkpoint + resume handoff (derived, not a copy of the session log). */
import type { TaskV3 } from "../shared/task-v3.js";
import { redactSecrets } from "./observation.js";

export interface CheckpointChecklistItem { id: string; text: string; checked: boolean; note?: string }
export interface CheckpointComment { author: string; at: number; body: string }
export interface RunCheckpoint {
  version: 1; taskId: string; title: string; status: string;
  acceptanceCriteria?: string; checklist: CheckpointChecklistItem[];
  pendingChecklist: CheckpointChecklistItem[];
  lastSeq?: number; lastTurn?: number; turnEndReason?: string;
  lastReport?: { executionId: string; summary?: string; changedFiles?: string[]; checks?: string[]; risk?: string };
  branches?: Record<string, string>; branch?: string; diffSummary?: string;
  lastError?: string; lastRejectionReason?: string;
  recentComments: CheckpointComment[]; nextSteps: string[];
  capturedAt: number;
}
export interface CheckpointSource { lastSeq?: number; lastTurn?: number; turnEndReason?: string; diffSummary?: string; now?: number; maxComments?: number }

const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const cut = (text: unknown, max: number): string | undefined => {
  if (typeof text !== "string" || text.trim().length === 0) return undefined;
  return redactSecrets(text).slice(0, max);
};

export function deriveCheckpoint(task: TaskV3, source: CheckpointSource = {}): RunCheckpoint {
  const now = source.now ?? Date.now();
  const checklist = (task.checklist ?? []).map((item: any) => ({
    id: String(item.id), text: cut(item.text, 300) ?? "", checked: item.checked === true,
    ...(item.note ? { note: cut(item.note, 300) } : {}),
  }));
  const executions = [...(task.executions ?? [])] as any[];
  const reportSource = [...executions].reverse().find((execution) => execution?.report);
  const lastFailure = [...executions].reverse().find((execution) => execution?.errorMessage || execution?.outcome === "failed" || execution?.outcome === "interrupted");
  const report = reportSource?.report
    ? {
      executionId: String(reportSource.id), ...(reportSource.report.summary ? { summary: cut(reportSource.report.summary, 600) } : {}),
      ...(Array.isArray(reportSource.report.changedFiles) ? { changedFiles: list(reportSource.report.changedFiles).slice(0, 30) } : {}),
      ...(Array.isArray(reportSource.report.checks) ? { checks: list(reportSource.report.checks).slice(0, 30) } : {}),
      ...(reportSource.report.risk ? { risk: cut(reportSource.report.risk, 400) } : {}),
    } : undefined;
  const comments = (task.comments ?? []).filter((comment: any) => comment?.body);
  const maxComments = source.maxComments ?? 4;
  const recentComments: CheckpointComment[] = comments.slice(-maxComments).map((comment: any) => ({
    author: comment.author?.kind === "agent" ? `agent:${String(comment.author.sessionId ?? "").slice(0, 40)}` : (comment.author?.kind ?? "user"),
    at: Number(comment.createdAt) || 0, body: cut(comment.body, 300) ?? "",
  }));
  const review = task.review as Record<string, unknown> | undefined;
  return {
    version: 1, taskId: task.id, title: task.title, status: task.status,
    ...(task.acceptanceCriteria ? { acceptanceCriteria: cut(task.acceptanceCriteria, 800) } : {}),
    checklist, pendingChecklist: checklist.filter((item) => !item.checked),
    ...(source.lastSeq !== undefined ? { lastSeq: source.lastSeq } : {}),
    ...(source.lastTurn !== undefined ? { lastTurn: source.lastTurn } : {}),
    ...(source.turnEndReason ? { turnEndReason: String(source.turnEndReason).slice(0, 120) } : {}),
    ...(report ? { lastReport: report } : {}),
    ...(task.branches ? { branches: task.branches } : task.branch ? { branch: task.branch } : {}),
    ...(source.diffSummary ? { diffSummary: cut(source.diffSummary, 500) } : {}),
    ...(lastFailure?.errorMessage ? { lastError: cut(lastFailure.errorMessage, 500) } : {}),
    ...(typeof review?.lastRejectionReason === "string" ? { lastRejectionReason: cut(review.lastRejectionReason, 500) } : {}),
    recentComments, nextSteps: list(task.nextSteps).slice(0, 8).map((step) => cut(step, 300) ?? "").filter(Boolean), capturedAt: now,
  };
}

export function hasNoRemainingWork(checkpoint: RunCheckpoint): boolean {
  return !checkpoint.lastRejectionReason && checkpoint.checklist.length > 0
    && checkpoint.pendingChecklist.length === 0 && checkpoint.nextSteps.length === 0;
}

export function buildHandoffMessage(task: TaskV3, checkpoint: RunCheckpoint, context: { runId: string; attempt: number }): string {
  const lines: string[] = [
    "## 续跑交接包（确定性，无完整日志）",
    `runId: ${context.runId}`, `attempt: ${context.attempt}`,
    `任务: ${checkpoint.taskId} · ${checkpoint.title} · 当前状态 ${checkpoint.status}`,
    `目标: ${cut(task.description || task.prompt, 800) ?? "（未填写）"}`,
  ];
  if (checkpoint.acceptanceCriteria) lines.push(`验收标准: ${checkpoint.acceptanceCriteria}`);
  lines.push("DoD 清单:");
  for (const item of checkpoint.checklist) lines.push(`- [${item.checked ? "x" : " "}] ${item.text}${item.note ? `（${item.note}）` : ""}`);
  if (checkpoint.checklist.length === 0) lines.push("- （无 checklist）");
  lines.push(`已完成项: ${checkpoint.checklist.filter((item) => item.checked).map((item) => item.text).join("；") || "（无）"} —— 不要重做。`);
  lines.push("未完成项: " + (checkpoint.pendingChecklist.map((item) => item.text).join("；") || "（无）"));
  if (checkpoint.lastReport) lines.push(`上一次报告 ${checkpoint.lastReport.executionId}: ${checkpoint.lastReport.summary ?? ""}${checkpoint.lastReport.changedFiles?.length ? ` · 改动 ${checkpoint.lastReport.changedFiles.join(", ")}` : ""}${checkpoint.lastReport.risk ? ` · 风险 ${checkpoint.lastReport.risk}` : ""}`);
  if (checkpoint.branches) lines.push(`分支: ${Object.entries(checkpoint.branches).map(([repo, branch]) => `${repo === "." ? "根仓" : repo}=${branch}`).join(", ")}`);
  else if (checkpoint.branch) lines.push(`分支: ${checkpoint.branch}`);
  if (checkpoint.diffSummary) lines.push(`diff 摘要: ${checkpoint.diffSummary}`);
  if (checkpoint.lastError) lines.push(`最后错误: ${checkpoint.lastError}`);
  if (checkpoint.lastRejectionReason) lines.push(`验收退回原因: ${checkpoint.lastRejectionReason}（即使清单已勾完，也要先处理退回意见并重新验证）`);
  if (checkpoint.recentComments.length) lines.push(`最近评论: ${checkpoint.recentComments.map((comment) => `${comment.author}: ${comment.body}`).join(" | ")}`);
  if (checkpoint.nextSteps.length) lines.push(`下一步: ${checkpoint.nextSteps.join("；")}`);
  if (checkpoint.lastSeq !== undefined || checkpoint.lastTurn !== undefined) lines.push(`断点: seq ${checkpoint.lastSeq ?? "?"} · turn ${checkpoint.lastTurn ?? "?"}${checkpoint.turnEndReason ? ` · ${checkpoint.turnEndReason}` : ""}`);
  lines.push("要求：先核对已有改动、DoD 和上轮报告，不要重做已完成项；只执行剩余工作。若没有剩余工作，直接进入 in_review，不额外消耗轮次。");
  return lines.join("\n");
}

export type ResumeStrategy = "same-session" | "new-session" | "no-work";
export interface ResumePlan {
  strategy: ResumeStrategy; shouldStartRun: boolean; prompt: string;
  sessionId?: string; checkpoint: RunCheckpoint; reason?: string;
}
export function planResume(task: TaskV3, previousExecution: { id: string; sessionId?: string } | undefined, options: {
  sessionAvailable: boolean; contextFull?: boolean; runId: string; attempt: number; source?: CheckpointSource;
}): ResumePlan {
  const checkpoint = deriveCheckpoint(task, options.source);
  if (hasNoRemainingWork(checkpoint)) {
    return { strategy: "no-work", shouldStartRun: false, prompt: "", checkpoint, reason: "no remaining work: all checklist items are checked and nextSteps is empty" };
  }
  const sessionId = previousExecution?.sessionId;
  if (options.sessionAvailable === true && options.contextFull !== true && sessionId) {
    return { strategy: "same-session", shouldStartRun: true, sessionId, checkpoint,
      prompt: `续跑 runId=${options.runId} attempt=${options.attempt}（同一会话）。先核对已有改动和 DoD，不要重做已完成项。\n${buildHandoffMessage(task, checkpoint, { runId: options.runId, attempt: options.attempt })}` };
  }
  return { strategy: "new-session", shouldStartRun: true, checkpoint,
    prompt: buildHandoffMessage(task, checkpoint, { runId: options.runId, attempt: options.attempt }) };
}
