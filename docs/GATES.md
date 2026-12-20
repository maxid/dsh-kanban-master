# 依赖门禁与人工等待（INT-303）

`src/shared/gates.ts` 统一四类门禁：`agent`（认领）、`manual`（手动启动）、`scheduled`（定时）、`review`（验收后续跑）。它们共享 `blockedBy` 评估；另有人工等待 `waitingForHuman` 独立标记。

## 设置

统一 settings（ledger.settings，默认值见 `gateSettings`）：

- `dependenciesEnabled?: boolean`（缺省 **true**）
- `dependencyGates?: { agent?, manual?, scheduled?, review? }`（每个缺省 true；false 时该门不查依赖）
- `dependencyGateOn?: "in_review" | "done"`（缺省 `in_review`）

## 依赖满足判定（`dependencyState` / `dependencyError`）

前置必须：存在、未 trashed、同 workspace，并且
- `gateOn:"in_review"`：status `in_review` 或 `done`，或已验收归档（archived + completionBasis "user"，或 archivedFromStatus "done"）满足；
- `gateOn:"done"`：status `done` 或上述已验收归档满足。
- in_progress/todo/backlog/canceled/未验收 archived/缺失/跨 workspace 均不满足（`status` 可为 `"missing"`）。
- 取消/归档/退回 in_progress 会使先前满足的依赖失效；验收为 done 重新满足。

`gateBlock(tasks, task, gate, settings)` 返回 `{allowed, code?, reason?, waiting?}`：
- 依赖未满足 → `code:"dependency_blocked"`、`reason` 列出每个等待前驱（`title (id, status)`）、`waiting` 数组；
- `waitingForHuman:true` 且 gate 不是 `manual` → `code:"waiting_for_human"`（manual 用户显式启动不被它拦）；
- 通过 → `{allowed:true}`。
`blockedByDependency(tasks, settings)` 返回需要展示的阻塞任务与等待前驱；`waitingForHumanTasks(tasks)` 是「待我处理」筛选（只用 waitingForHuman，绝不读 blocked）。
`waitingForHuman` 与 `blocked` 独立：`setWaitingForHuman` 不修改 blocked，反之亦然。

## 集成点

- `taskboard_move`（agent）的 todo→in_progress：改为 `gateBlock(ledger.tasks, task, "agent", ledger.settings)`（替换原 done-only 检查）；跨 workspace claim 仍先拒绝。
- `SchedulerService`：dispatch 前先 `gateBlock(..., "scheduled", settings)`，被拦则记录 `execution.lastSkipReason` (`dependency_blocked` / `waiting_for_human`) 与系统评论，不调用 dispatch。等待解除后下一 tick 会正常触发。
- `manual` / `review` 门禁通过 `gateBlock` 提供给手动启动和验收续跑的调用方（尚未接入 UI）。
- `validateBlockedBy`（INT-203）继续负责创建/更新时的环、自引用、重复、缺失、跨 workspace 拒绝。

## 测试

`tests/gates.test.mjs` 4 项覆盖：四类 gate 共用 blockedBy、gate 开关、strict done 模式、满足状态转换、等待与 blocked 独立、跨项目 claim 仍拒绝、待我处理筛选。`tests/tools.test.mjs` 中原有 dependency_blocked 用例继续通过；全量 `npm test` 68/68。
