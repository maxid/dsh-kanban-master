# Execution Engine（INT-301）

`src/host/execution.ts` 是 host 侧的可测试执行编排核。它只通过 `TaskCenterService.store` 的单一串行写入口写账本；真正的 DSH agent/session 创建通过注入的 `ExecutionBackend` 完成。

## 接口

```ts
interface ExecutionBackend {
  start(request: ExecutionStartRequest): Promise<ExecutionHandle>;
  isAlive?(sessionId: string): boolean | Promise<boolean>;
}
interface ExecutionHandle { sessionId: string; completion: Promise<{ok:boolean; error?:string}>; cancel?(): void|Promise<void>; }
new ExecutionEngine({ service, backend, maxConcurrent = 1, now });
```

- `startTask(taskId, {ifVersion?, resumeFrom?})`：创建一个 `outcome:"queued"` 的执行记录并排入 FIFO 队列；有并发空位时立即 `backend.start`。
- `stop(executionId)`：取消 queued/running 运行，记录活跃 `goalId`，调用 handle.cancel（DSH Goal 暂停、保留收件箱、不归档、不 dispose 会话），清 claim；任务保持原泳道（进行中的任务停止后仍在进行中，不退回待办，不自动重试）。
- `retry(executionId)`：只接受 `failed|interrupted|canceled`；新增执行记录并递增 `attempt`，通过 `resumeSessionId` 复用原执行会话。`retryFrom` 指向上次执行；有待继续的 DSH 目标时，按 `goalId` 恢复原目标，不重复发送任务提示。重试不消耗看板续跑轮次，DSH 目标轮次仍累计。
- `resume(executionId)`：复用上一条 execution 的 `sessionId`（`resumeSessionId`），`continuationRound+1`。
- `reconcile({autoResume?})`：启动对账。读取 running 记录：`backend.isAlive(sessionId)` 为真 → adopt 计数并保留；失联 → `outcome:"interrupted"`、清 claimedBy、`waitingForHuman=true` 并写原因；queued 记录恢复入队。
- `activeCount` / `queuedCount` / `busy` / `waitForIdle()`。
- `maxConcurrent` 默认 **1**（测试与本地安全默认；可配置）；队列严格 FIFO，只统计本 engine 的 active。

## 执行记录字段（task.executions[]）

`id, outcome, attempt, continuationRound, queuedAt, createdAt, startedAt, endedAt, sessionId, resumeSessionId?, model, presetId, permission, subagent, errorMessage?`

- queued：入队即持久化；任务保持 todo，不设置 claimedBy。
- running：`backend.start` 成功后写 running、sessionId、startedAt、lastActivityAt；任务（未锁 status）从 todo→in_progress；`claimedBy=sessionId`、claimedAt。
- succeeded：写 endedAt；任务 in_progress→in_review（受 status 锁定保护）、清 claimedBy；**永远不写 done**。
- failed：写 endedAt/errorMessage；任务保持 in_progress、`waitingForHuman=true`、waitingReason 带错误；清 claimedBy。**不会写成完成**。
- 已有的 `taskboard_execution_report` 会挂到同一 execution 的 `report` 字段。

## 子智能体

任务可选指定 `subagent: "codex" | "claude-code"`（默认无 / `null`；仅用户可配置）。执行提示词会要求 DSH 父会话通过对应原生委派工具 `subagent_codex` / `subagent_claude_code` 将主体工作交给该子智能体，并在 `prompt` 中提供完整自包含上下文；子智能体完成后父会话核对结果并提交执行报告，若工具不可用或子智能体失败则如实报告失败。续跑交接提示词同样保留该要求。

执行记录保存本次 `subagent`。重试/续跑时若任务的 `subagent` 相对上次执行发生变化，会新建会话并写新的委派提示词，避免恢复仍指向旧子智能体的 Goal；未变化时继续复用原会话。执行组 `workFingerprint` 包含该字段，确认后修改需重新确认。

## 重启与队列

- 队列在内存中；queued 记录持久化在 ledger。`reconcile()` 把它们重新入队，因此重启不会丢失排队。
- 旧 host 的 running 记录如果在重启后 session 已死：标 interrupted、清 claim、进入 waitingForHuman（`autoResume:true` 时用 resume 重新派发）。
- 一个 task 同时只允许一个 queued 或 running execution（start 返回 409 conflict）。

## 关联实现

- DSH 会话 / Goal 后端与子智能体委派：[DSH-EXECUTION-BACKEND.md](./DSH-EXECUTION-BACKEND.md)
- 租约、心跳与启动对账：[RUN-SUPERVISOR.md](./RUN-SUPERVISOR.md)
- 错误分类、退避与续跑预算：[RETRY-POLICY.md](./RETRY-POLICY.md)
- 断点续跑与上下文交接：[CHECKPOINT.md](./CHECKPOINT.md)
- 执行组串行 / 并行编排：[EXECUTION-GROUPS.md](./EXECUTION-GROUPS.md)
- 并发上限来自统一设置 `maxConcurrent`（未显式设置时由宿主回退到默认值 3）。
