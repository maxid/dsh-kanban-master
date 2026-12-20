# 执行与验收

- 状态机：`todo → in_progress → in_review → done`；`done` 仅 `task.accept`（user）可进入。
- **验收通过**：`task.accept {id, ifVersion, confirmUnchecked?}`。有未勾 checklist 且没有 `confirmUnchecked:true` 时会返回 409 `unchecked-checklist`；成功写 `completionBasis:"user"`、`review.acceptedBy/reportExecutionId`、history `accepted`。
- **退回**：`task.reject {reason}` → `in_review → in_progress`，并让下一次执行 prompt 带「上次验收退回原因」。
- **执行动作**：`execution.start / stop / retry / resume` 需要 `service.executionEngine`，未装配返回 501 `not-configured`。
- **执行组**：serial/parallel 规划已实现（`docs/EXECUTION-GROUPS.md`），但尚未接 UI/API/Engine。
- **可靠性**：lease/adopt、checkpoint/handoff、retry 策略是独立模块；**尚未接进 ExecutionEngine 派发链路**（见已知限制）。
