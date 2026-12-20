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
