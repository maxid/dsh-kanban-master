# 执行组（INT-314，部分）

`src/host/execution-group.ts`：`ExecutionGroup` 字段 `id,title,policy,taskIds,maxConcurrency?,gateOn?,onFailure,paused,createdAt,updatedAt,cancelledAt?`。
存储：`ledger.settings.executionGroups`；`readExecutionGroups(ledger)` 读回，因此跨重启保留。

- `createGroup/updateGroup/cancelGroup/removeTaskFromGroups`（校验 policy/gateOn/唯一 taskIds/正整数并发）。`cancelGroup` 设 paused+cancelledAt。
- `planGroupGroup(input, group)` / `planGroups(input)`：纯规划（不派发、不写 ledger）。
  - serial：按 taskIds 顺序；只有前一个达到 `gateOn`（`in_review` 默认，或 `done` 严格）才放行下一个；in_progress 占住门；waitingForHuman/dependency_blocked 阻塞；每次最多返回 1 个 dispatch。
  - parallel：所有已达门任务可并行；dispatch ≤ min(组 `maxConcurrency`(默认2)-组内 running, 全局 `globalMaxConcurrency`(默认3)-全局 running)；未隔离写任务同 workspace 默认并发 1（`workspace_concurrency_limit`），可配 `modelMaxConcurrency`。blocked reason 可读。
  - `onFailure:"halt"`：组内最新 execution 为 failed/interrupted → state halted，全部后续 blocked group_halted；`continue` 正常继续。paused/canceled→不 dispatch。无任务→empty；全达门→done。
  - blockedBy：用既有 `dependencyState` + 组 gateOn；未满足→`dependency_blocked`。
  - progress: `{gateReached,total}`；running 数组可见。

## 测试

`tests/execution-group.test.mjs` 4 项：serial in_review/done gateOn 切换与严格模式；parallel 组/全局上限 + 未隔离 workspace 上限；halt/continue/pause/cancel/remove/校验；blockedBy 联动 + LedgerStore 新 service 重启读回 paused groups。`npm test` 102/102。docs/EXECUTION-GROUPS.md。

## 未完成 / 限制

- **没有接入 ExecutionEngine/调度器**：plan 只是计算，谁调用 dispatch/启动任务/写 nextRunAt 未接；无 TaskCenter API 命令；组进度不自动更新。
- **UI 多选「串行执行/并行执行」入口与组状态展示未实现**（清单5未勾）。
- 队列公平（优先级+FIFO+轮转）未实现，只是顺序遍历 group/taskIds。
- `onFailure:"continue"` 的计数/状态未持久化；暂停时是否停止已跑 run 无操作。
- 与 INT-313 重试没有联动。
