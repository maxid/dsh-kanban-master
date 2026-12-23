# 错误分类、重试退避、轮次上限（INT-313，部分）

`src/host/retry-policy.ts`：
- `classifyError(input)` → transient（429/timeout/5xx/stream interrupted/空响应）、network（DNS/连接不可达，含 `getaddrinfo` / `ENOTFOUND` / `ECONNREFUSED` 等）、context（上下文溢出/max-tokens/maxGoalRounds/step limit）、infrastructure、config_permission、user_cancel、no_progress、unknown。
- network 错误单独累计 `retryState.networkRetries`，不复用瞬态重试的 3 次上限：退避同样按 30s→2m→10m 并封顶 10m 循环，不升级为 `waitingForHuman`；等待期间任务卡片显示统一状态「等待中」，用 `data-wait-reason` 与图标区分原因（`network` 地球图标，其余自动重试 `retry` 时钟图标，`title`/`aria-label` 给出详情），同工作区的其他自动进度任务保持排队，当前任务重试成功后才继续。`resetRetryBudget` 同时清零 `networkRetries`。
- `readRetryBudgets(task)`：`transientRetries`、`networkRetries`、`continuationRound`、`noProgressStreak`；由 `task.executions` 初始推导 + 持久化的 `task.retryState`（重开 service 仍读回）。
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

## Engine 自动接线（INT-317）

`ExecutionEngineOptions` 新增 `retryPolicy?: Partial<RetryPolicy>` 与可注入 `scheduleTimer`。`index.ts` 装配引擎时传入 `DEFAULT_RETRY_POLICY`（global maxConcurrent=3）。有 retryPolicy 时：

- `#settle` 失败调用 `planRetry` + `applyRetryDecision`（预算/nextRetryAt/history/system comment）；不再像旧行为立刻 waitingForHuman。
- `retry_transient` → `execution.nextRetryAt` + `retryAction:"retry"`，用 `scheduleTimer` 到期调用 `engine.retry(executionId)`；`continue`（context/max-tokens 等）→ `nextRetryAt=now` + `retryAction:"resume"` → `engine.resume`。
- timer 到点先经 store mutate 清掉旧 nextRetryAt（避免重启重复安排），再 retry/resume；冲突/异常保留 failed 记录等待人工。
- `schedulePendingRetries()`：扫描 failed 且 nextRetryAt 数字的 execution，按 `nextRetryAt-now` 重挂 timer；同 execution 去重。`index.ts` 在 `engine.reconcile()` 后调用。
- 无 retryPolicy 时保持旧行为（failed 直接 waitingForHuman）。
- 结果：3 次瞬态失败→3 次 timer（30s/2m/10m），第4次失败 wait_human；max-tokens 失败→continue 轮 (continuationRound 1)；timer fired success → in_review。
- tests/engine-retry.test.mjs 3 项（fake timing，fake backend），npm test 122/122。

仍未做：CRON/time of nextRetryAt 等持久化定时跨进程在真实 host 的完整演练；到点 retry 的 conflict 重新排程；checkpoint/lease 等之前缺口。

## 网络故障等待与串行清理（v0.2.0 后修复）

- DNS/连接类失败（如 `NETWORK: ... getaddrinfo ENOTFOUND opencode.ai`）归为 `network`，按网络退避反复等待恢复；不再落入 `unknown → wait_human`，因此不会释放串行泳道导致后续任务连环失败。
- 存在待恢复网络失败或网络重试正在执行时，工作区内新的自动进度任务保持排队；网络重试自身（`retryFrom`）允许继续，成功后自动恢复后续任务。
- 串行模式下「清理待人工」会重置预算并把旧网络失败重新排队：只有泳道首任务执行，其余保持 `queued`（卡片显示「排队中」）；`failed/canceled/interrupted` 的最新执行不再显示为「进行中」，自动退避等待统一显示「等待中」并以原因图标区分。
- 覆盖：`tests/retry-policy.test.mjs`、`tests/group-runner.test.mjs`、`tests/clear-waiting.test.mjs`、`tests/engine-retry.test.mjs`、`tests/ui-browser.test.mjs`。
