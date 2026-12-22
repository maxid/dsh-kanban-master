# 执行动作与验收 / 退回（INT-308）

## Host 命令（POST /kanban-master/api/command）

| op | payload | 语义 |
| --- | --- | --- |
| `task.accept` | `id`, `ifVersion`, `confirmUnchecked?` | **仅 `actorKind:"user"`**（HTTP owner）。只允许 `in_review → done`；若有未勾 checklist 且未传 `confirmUnchecked:true` → 409 `unchecked-checklist`，不写入。成功后写 `completionBasis:"user"`、`review.acceptedAt/acceptedBy:"user"`、`review.reportExecutionId`（最近带 report 的 execution id，如有）、`history` 追加 `{kind:"accepted", by:"user", at, note:"accepted with report <id>"}`；`updatedBy:{kind:"user"}` |
| `task.reject` | `id`, `ifVersion`, `reason`（1..4000） | 仅 user；`in_review → in_progress`，写 `review.lastRejectionReason`/`rejectedAt`/`rejectedBy` 与 `history {kind:"rejected", note:reason}`。下一次 `ExecutionEngine` 的 prompt 会包含「上次验收退回原因：…」 |
| `task.release` | `id`, `ifVersion` | 只有 `in_progress` 且 `claimedBy` 存在；`→ todo`、清 `claimedBy/claimedAt`、version+1 |
| `execution.start` | `id`, `ifVersion?` | 调 `service.executionEngine.startTask`；未配置 engine → 501 `not-configured`；已运行的 execution 冲突由 engine 抛 `conflict` |
| `execution.stop` | `executionId` | `engine.stop` → 队列/运行中取消（不自动重试） |
| `execution.retry` | `executionId` | 只允许 failed/interrupted/canceled → 新 execution |
| `execution.resume` | `executionId` | 复用前一 sessionId，continuationRound+1 |

`TaskCenterService.executionEngine?: ExecutionEngine` 由宿主/测试装配；当前 `src/index.ts` 未创建真实 DSH agent backend（仍为接口注入）。
`buildExecutionPrompt(task)` 会把 `task.review.lastRejectionReason` 附在 prompt 末尾。

## UI（client.js 详情抽屉）

- `in_review` 才显示验收区：「验收通过」「退回修改」+「退回原因」输入。
- 未勾 checklist 数量 >0 时显示「还有 N 项验收清单未勾选」，直接点验收不会发写入，只在面板显示提示；勾选「未勾完也确认验收」后再次点击才带 `confirmUnchecked:true` 发命令。
- 退回按钮在 reason 为空时 disabled；点击后撤回修改，reason 显示在下一次执行提示词。
- 按状态显示/禁用执行动作：`todo`→「立即执行」；running/queued→「停止」；最近 failed/interrupted/canceled→「重试」；最近 succeeded→「续跑」；`in_progress` 且 claimedBy→「释放认领」。所有按钮带 `data-action`，busy 时 disabled；服务端错误显示 toast。
- `done` 只可通过「验收通过」进入（in_review 的普通过渡按钮不再包含 done）。agent 通过 `task.accept` 调用会被 `human-only-done` 拒绝。

## 测试

- `tests/acceptance-flow.test.mjs` 3 项：agent→accept 拒绝；未确认未勾清单 → `unchecked-checklist` 不改状态；reject 后 execution.start 的 backend request prompt 含退回原因；confirmUnchecked 验收写 audit + reportExecutionId；release；start/stop/retry；无 engine → 501。
- `tests/ui-browser.test.mjs` 第 3 个 Chrome 用例：未勾确认提示→勾选确认→验收通过（done）；退回原因必填→提交→in_progress + reason；释放认领；立即执行→停止→重试→backend resolve→in_review→验收通过。
- `npm test` 82/82。

## 当前未完成 / 限制

- **真实宿主完整闭环未验证**（建卡→执行→报告→验收）。真实 `ExecutionEngine` backend 还没接入 DSH agent/session；本任务用 Node fixture + 可注入 fake backend 验证命令/UI 流程。INT-301/311 的 backend 与可靠性工作仍是缺口。
- `合并 / 清理 worktree` UI 动作未接入（INT-304/305 git 功能可调用，但还没有 host 命令/按钮）；未将其伪装为完成。
- “执行完成的 in_review 通知”未实现主动推送/polling toast；UI 在命令后重新读取 state。
- Claim/README/CHANGELOG 已同步命令契约（CONTRACT 的 command 表）。
