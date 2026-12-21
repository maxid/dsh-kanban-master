# 调度器（INT-302）

`src/host/scheduler.ts` 提供 host 侧、无需浏览器的调度服务。

## Cron

- `parseCron(expr)`：五段（分 时 日 月 周），支持 `*`、`*/n`、单值、`a-b`、逗号列表；周 0/7 都是周日。
- `nextCronTime(match, from)`：从 `from` 后下一个整分钟开始，本地时间匹配；4 年内无匹配返回 null。
- `parseRunAt(value)`：epoch ms、数字字符串或 ISO 字符串。

## SchedulerService

```ts
new SchedulerService({ service, dispatch, now?, skipAfterMs?=5min, tickMs?=60s, timers? })
scheduler.start(); scheduler.dispose(); await scheduler.tick(now?)
```

- `start()`: `setInterval(tickMs)` + 3 秒补一次启动 tick（host 内，不依赖浏览器）；`dispose()` 清 timer。
- 每个 tick 只处理 `execution.mode:"scheduled"`、`status:"todo"`、未 trashed 的任务。
- **一次性 `runAt`**：到点且未超过错窗 → `dispatch(taskId)`；成功后清 `runAt`、`mode` 回 `claim`、记 `lastRunAt`。错窗（`now - due > skipAfterMs`，默认 5 分钟）→ 不 dispatch，记录 `lastSkipReason:"missed-window"`、`lastSkipAt`、`lastScheduledDue`，并加系统评论。
- **五段 cron**：`nextRunAt` 缺失时先计算并持久化；到点 → dispatch → 把 `nextRunAt` 推进到下一个匹配；同窗口重复 tick 不会重复触发。错窗 → 跳过一次并推进 `nextRunAt`、记录原因。
- **并发保护**：`dispatchingRunAt` 在 dispatch 前持久化，重入 tick 看到它不重复派发；`tick()` 自己共享 in-flight promise。`dispatch` 抛错 → `lastError`/`lastSkipReason:"dispatch-failed"`，不崩溃。
- **取消/归档/trashed**：不调度（不触发）。
- **重启**：`nextRunAt`、`runAt` 等状态都在 ledger；新的 SchedulerService 对已消费的一次性任务不会再触发，对未到点的 cron 继续；错窗按 skipAfterMs 判定。
- `tick` 返回 `{dispatched, queued, skipped, errors}`。
- 通过 `dispatch` 与 INT-301 ExecutionEngine 联动：`tick` 触发 `dispatch(taskId)` → `engine.startTask` 进入 FIFO 队列（测试用例覆盖）。

## 周期完成策略

`applyPeriodicCompletion(ledger, taskId, executionId, ok, now)`：
- `periodicCompletion:"rearm"`：本轮成功后将同一卡 status 置回 todo、`nextRunAt` 指向下一 cron、记录 lastHandledExecutionId、清 claim、加系统评论；同一 executionId 不重复处理。
- `periodicCompletion:"spawn"`（默认）：本轮卡的 `execution.mode` 置 claim 并进入 in_review；复制一份 todo 卡承接下一 cron（新 id、新 version 1/createdAt、清空执行与评论、execution={mode:"scheduled",cron,nextRunAt,periodicCompletion:"spawn"}）。
- 失败 `ok=false` 不做周期推进；送到下一轮时应由调用方决定。
- cron 无未来匹配时：rearm 返回 todo 并评论 cron dead；spawn 停在 in_review 并执行 mode 回 claim。

## 限制

- 调度器目前不在 host index 自动 start（需要外部装配 `ExecutionEngine` backend）；模块/测试与 ExecutionEngine 联动已验证。
- `periodicCompletion` 的自动调用需要执行完成钩子；当前由调用方显式调用 `applyPeriodicCompletion`（INT-311/313 的执行监督层会接）。

## 接线补口（2026-12-21）

- `src/index.ts` 在 agents 注入装配 ExecutionEngine 时构造并 `start()` 一个 `SchedulerService`（`dispatch: engine.startTask`），随插件 effect 释放；默认定时器 unref，`tickMs=60s`，启动 3s 后先补跑一次。
- `ExecutionEngine.#settle` 成功结算时在同一账本变更内调用 `applyPeriodicCompletion`（rearm/spawn）。
- UI 任务编辑对话框支持设置 cron / runAt / 周期完成策略（经 `task.update` 校验）。
