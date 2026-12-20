# 断点续跑与上下文交接（INT-312，部分）

`src/host/checkpoint.ts`：

- `deriveCheckpoint(task, source?)`：确定性派生紧凑 Checkpoint（`version:1`）：taskId/title/status、acceptanceCriteria、checklist + pendingChecklist、lastSeq/lastTurn/turnEndReason（由 source 提供）、lastReport（最近带 report 的 execution：summary/changedFiles/checks/risk）、branches/branch、diffSummary、lastError、lastRejectionReason、最近最多 4 条评论（每条 ≤300 字）、nextSteps≤8、capturedAt。不复制 prompt/完整日志；文字过 `redactSecrets`。
- `hasNoRemainingWork(cp)`：有 checklist 且全部勾选且 nextSteps 为空。
- `buildHandoffMessage(task, cp, {runId, attempt})`：确定性 markdown 交接包—runId/attempt、任务、目标、验收标准、DoD 清单、已完成/未完成、报告、分支、diff 摘要、最后错误、退回原因、最近评论、下一步、断点 seq/turn；结尾要求先核对已有改动/DoD、不重做，无剩余工作直接 in_review。不含完整 prompt/日志；敏感文本脱敏。
- `planResume(task, previous, {sessionAvailable, contextFull?, runId, attempt})` → `{strategy:"same-session"|"new-session"|"no-work", shouldStartRun, prompt, sessionId?, checkpoint, reason?}`：
  - `no-work`：`shouldStartRun:false`，不消耗轮次。
  - 同会话可用且上下文未满 → `same-session`，保留 previous.sessionId，prompt 带 runId/attempt。
  - 会话不可用/上下文满 → `new-session`，prompt 为交接包。

## 测试

`tests/checkpoint.test.mjs` 4 项：Checkpoint 字段/截断/脱敏/不复制完整日志；交接包字段、runId/attempt、无敏感信息；无剩余工作 → no-work 不启动；same-session 优先 vs contextFull/unavailable → new-session。`npm test` 94/94。

## 仍未完成

- 未接入任何真实 DSH 会话日志派生（lastSeq/lastTurn 由调用方 source 传，未从 session log 自动读取），未接 `ctx.agents.resume`；没有实际执行同会话/新会话续跑。
- 未接入 ExecutionEngine.resume/ExecutionStartRequest：`planResume` 生成的 prompt/session 尚未被派发路径消费；checkpoint 未持久化到 execution.record。
- “无剩余工作直接 in_review”只在计划层返回 no-work，未自动执行状态迁移。
- comment 截断/敏感信息脱敏用了 observation 的 redactSecrets，但没有对完整执行报告所有字段做独立审计。

## Engine 接入（INT-319）

`ExecutionEngine.#dispatch` 对 continuation（`continuationRound > 0` 或 `resumeSessionId`）调用 `planResume(task, {id: executionId, sessionId: record.resumeSessionId ?? record.sessionId}, {sessionAvailable:true, runId: executionId, attempt})`：
- 把 `plan.prompt` 作为 backend.start 的 prompt（含 `续跑 runId=… attempt=…` 与交接包：DoD/报告/错误/分支/评论；要求先核对、不要重做）。
- `plan.checkpoint` 持久到 `execution.checkpoint`。
- `plan.strategy === "no-work"`：不调用 backend；store mutate 把 execution 置 `outcome:"succeeded"`、`noWork:true`，任务（非 locked）`in_progress→in_review`，清 claim，释放 lease，不产生额外轮次。
- 非 continuation 的普通 start 仍使用 `buildExecutionPrompt`（含验收退回原因）；auto retry 的 transient 失败无 resumeFrom，不走 handoff。
- `tests/engine-handoff.test.mjs` 2 项：resume prompt 含 runId/attempt/DoD/不要重做，execution.checkpoint 持久 pending 项；全 checklist 勾完 + 无 nextSteps 时 backend request 0、outcome succeeded/noWork/in_review。`npm test` 129/129。
- 仍未接真实 session 日志：lastSeq/lastTurn 仍由 source 提供（Engine 调用 planResume 未传 source），无 ctx.agents.resume 真实会话行为变化（DshBackend 已优先 resume）。
