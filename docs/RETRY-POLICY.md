# 错误分类、重试退避、轮次上限（INT-313，部分）

`src/host/retry-policy.ts`：
- `classifyError(input)` → transient（429/timeout/5xx/stream interrupted/空响应）、context（上下文溢出/max-tokens/maxGoalRounds/step limit）、infrastructure、config_permission、user_cancel、no_progress、unknown。
- `readRetryBudgets(task)`：`transientRetries`、`continuationRound`、`noProgressStreak`；由 `task.executions` 初始推导 + 持久化的 `task.retryState`（重开 service 仍读回）。
- `planRetry(task, error, {policy?, now?, random?})`：默认 maxTransientRetries=3、backoff [30s,120s,600s] ±20% 抖动（随机 0.5 取中心）、maxAutoContinuations=5、noProgressLimit=3；transient→`retry_transient` + nextRetryAt；context→`continue`；达到上限 → `wait_human` + waitingReason + suggestion；config_permission→直接 wait_human；user_cancel→stop 且不 waitingForHuman；unknown→wait_human。
- `applyRetryDecision(taskDraft, decision, now, error?)`：写 `execution.errorCategory/lastError/nextRetryAt`、`retryState` 计数、history（retry_scheduled/continuation_planned/retry_exhausted/retry_stopped）与系统评论。`wait_human` 写 `waitingForHuman` + `waitingReason`。
- `resetRetryBudget(task, now)`：重置 transient/continuation/noProgress 计数、清 waitingForHuman 与 nextRetryAt、history `retry_budget_reset`（人可继续）。
- `task.board`/UI 未加。

## 测试

`tests/retry-policy.test.mjs` 4 项：分类断词；429→timeout→stream→超 max 的连续 backoff 30s/2m/10m 与审计；context 五轮后 wait_human、no-progress 三次后 wait_human；config/user_cancel 不重试；经 LedgerStore 写盘 + 新 TaskCenterService 重读，transientRetries/nextRetryAt/errorCategory 保持。`npm test` 98/98。

## 仍未完成 / 限制

- 未接入 ExecutionEngine/调度器：何时调用 planRetry/applyRetryDecision、谁按 nextRetryAt 调度重试均未接；没有真实故障注入执行。
- 未加 TaskCenterService/UI 的“立即继续 / 重置预算”命令与按钮（仅有 `resetRetryBudget` 纯函数）。
- no_progress 的实际进展检测未接。
- 无 `maxAutoContinuations` 配置从 settings 读取（硬编码默认）。

## 立即继续 / 重置预算（INT-313 后续补齐）

`task.retry_continue {id, ifVersion}`（user/UI）：
- 仅当最后一条 execution 是 `failed|interrupted|canceled` 才允许（否则 409 `conflict`）。
- 调 `resetRetryBudget(task)` 清 `transientRetries/continuationRound/noProgressStreak`，清 `waitingForHuman`/`waitingReason`，`task.version += 1`，写 `history` `retry_budget_reset`。
- 若 `service.executionEngine` 已装配，随后 `engine.retry(latestExecutionId)` 发起新的 execution（返回 `{resumed:true,executionId}`）；无 engine 则 `resumed:false`（仅重置）。
- UI 详情抽屉在 `waitingForHuman` 且最近 execution 为 failed/interrupted/canceled 时显示「继续并重置预算」按钮（`data-action="retry-continue"`）。
- `tests/retry-continue.test.mjs` 3 项 + Chrome 用例第5项：重置审计/清 waiting；engine.retry 调用；非失败状态拒绝；点击「继续并重置预算」→ waitingForHuman false、retryState 清零、version 2、engine.retry("e-ui-failed")。`npm test` 119/119。
- 仍未接：自动按 nextRetryAt 调度重试；engine.retry 仍失败时不会自动降级/再次提示。
