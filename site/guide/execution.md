# 执行与验收

- 状态机：`todo → in_progress → in_review → done`；`done` 仅 `task.accept`（user）可进入。
- **验收通过**：`task.accept {id, ifVersion, confirmUnchecked?}`。有未勾 checklist 且没有 `confirmUnchecked:true` 时会返回 409 `unchecked-checklist`；成功写 `completionBasis:"user"`、`review.acceptedBy/reportExecutionId`、history `accepted`。
- **退回**：`task.reject {reason}` → `in_review → in_progress`，并让下一次执行 prompt 带「上次验收退回原因」。
- **执行动作**：`execution.start / stop / retry / resume` 需要 `service.executionEngine`，未装配返回 501 `not-configured`。
- **执行组**：serial/parallel 规划已实现（`docs/EXECUTION-GROUPS.md`），但尚未接 UI/API/Engine。
- **可靠性**：lease/adopt、checkpoint/handoff、retry 策略是独立模块；**尚未接进 ExecutionEngine 派发链路**（见已知限制）。


<figure>
<img src="/state-machine.svg" alt="任务状态机：backlog→todo→in_progress→in_review→done，只有人可确认 done。" width="1200" height="680" loading="lazy">
<figcaption>新状态机图。</figcaption>
</figure>

<figure>
<img src="/reliability-timeline.svg" alt="可靠性恢复时间线：失败、退避、续跑、待验收、done；标注为设计意图，未接 Engine。" width="1200" height="680" loading="lazy">
<figcaption>可靠性恢复时间线（规划）。</figcaption>
</figure>

<figure>
<img src="/execution-groups.svg" alt="执行组图：串行门控与并行并发限制。" width="1200" height="680" loading="lazy">
<figcaption>执行组：串行与并行。</figcaption>
</figure>
