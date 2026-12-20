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

## API + 多选 UI（补口）

- TaskCenterService 命令：`group.create {title,policy,taskIds,maxConcurrency?,gateOn?,onFailure?}`（validation task exists, creates, stores in ledger.settings.executionGroups）；`group.update {id,patch}`（允许 title/taskIds/maxConcurrency/gateOn/onFailure/paused，未知字段 400）；`group.cancel {id}`；`group.plan` 返回 `planGroups(...)` 的完整计划（含 state/blocked/dispatch/running）。
- UI：看板卡片新增 checkbox（aria-label `选择任务 <title>`）；看板顶部 `[data-section="group-actions"]` 显示已选 N 项、`串行执行`/`并行执行`/`清除选择`；创建走 `group.create`，成功后清选择并 toast（提示尚未自动调度）。维护视图 `[data-section="groups"]` 列出标题、policy、暂停/取消/进行中、gateOn、已达门数量。
- tests：`tests/group-commands.test.mjs`（create→persist→update paused→cancel→group.plan canceled state→invalid input），Chrome 第 8 例（多选 Beta/Gamma→串行执行→settings group serial 2 taskIds→维护显示 串行/0/2 已达门）。`npm test` 132/132。
- 仍缺：UI 只显示已保存 group 字段+gate 进度，不显示 group.plan 的 blocked 原因/具体 state（halted/completed）也不显示 dispatch；无 UI pause/cancel 按钮；无多选 shift 批量等。

## 全局公平分配（清单2补口）

- `planGroups` 不再只是逐组独立规划：先得到每组的候选 dispatch，再用全局剩余并发 `globalMax - 运行中` 做**轮转（round-robin）**分配：每轮每个 group 最多拿 1 个 slot；slot 用尽后剩余候选标 `concurrency_limit`。
- 同时跨组检查 `workspaceMaxConcurrency`（未隔离写任务）与 `modelMaxConcurrency`；跨组冲突分别标 `workspace_concurrency_limit` / `model_concurrency_limit`。
- 测试：两 parallel groups、global=3 → 总计 3（g1 2 + g2 1），各先得 1；同 workspace 未隔离两组仅 1 个 dispatch，另一个 blocked；同 model 上限 1 也只有 1 个。`tests/execution-group.test.mjs` 5 项通过；`npm test` 133/133。
- 公平性只在单次 plan 内轮转；未做跨 tick 持久 cursor/优先级加权，也不存在真正的 FIFO 队列实现（无运行时调度接入）。
