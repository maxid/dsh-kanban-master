# taskboard_* 工具契约（INT-205）

统一账本上的 10 个 agent 工具。名称/主要参数/错误码沿用 dsh-taskboard；全部写操作经
`LedgerStore` 的串行队列，带 `ifVersion` 的操作在队列内用最新 draft 再次校验（过期就失败、
不写入）。错误消息以 `Error: <code>: …` 开头，模型可据此纠正参数或重新读卡。

| 工具 | 写 | 关键参数 | 说明 |
| --- | --- | --- | --- |
| `taskboard_list` | 否 | `workspaceId?`, `status?`, `urgency?`, `includeTrashed?` | 返回 revision + 精简任务列表（含 version/claimedBy/blocked/checklist 进度）；默认隐藏已软删除 |
| `taskboard_get` | 否 | `id` | 完整 Task v3（含清单每一项的 id、评论、executions、version） |
| `taskboard_create` | 是 | `title`, `workspaceId`, `urgency`（或统一 `priority` 由 API）；`status?`（默认 todo）、`description?`、`prompt?`、`blockedBy?`、`checklist?`、`waitingForHuman?`、`waitingReason?`、`execution?`、`model?`、`permission?`、`isolation?`、`presetId?` | 创建 Task v3；`blockedBy` 校验同 workspace/自引用/重复/缺失/环 |
| `taskboard_update` | 是 | `id`, `ifVersion`；`title?`, `description?`, `prompt?`, `urgency?`, `blocked?`, `blockedBy?`, `waitingForHuman?`, `waitingReason?`, `permission?` | 用 `ifVersion` 防覆盖。`model`/`execution` 为 owner 所有：agent 传入直接拒绝（`invalid_input`）；`blocked` 与 `waitingForHuman` 独立 |
| `taskboard_move` | 是 | `id`, `status`, `ifVersion`；`archiveSessions?`（兼容参数，暂不执行归档） | 状态机；`todo→in_progress` 是认领：必须同 workspace 且 blockedBy 全部 done/archived，否则 `workspace_mismatch` / `dependency_blocked`。agent 的 `→done` 永远拒绝（`forbidden`）。离开 in_progress 释放 claimedBy |
| `taskboard_comment_add` | 是 | `id`, `body`（1..4000） | 队列内原子追加 comment，不会用旧快照覆盖；输出新 comment id + 新 version |
| `taskboard_comments` | 否 | `id` | 评论按 oldest-first |
| `taskboard_delete` | 是 | `id`, `ifVersion` | 软删除（`trashedAt`），不物理删除；in_progress 被他人持有时 `forbidden` |
| `taskboard_checklist` | 是 | `id`, `action`（add/check/uncheck）, `ifVersion`, `items?`, `itemId?`, `note?` | `add` 1..10 条、最多 30 条；check 记录 checkedBy/checkedAt/note。勾清单**绝不**把任务变 done |
| `taskboard_execution_report` | 是 | `summary`（1..2000）, `changedFiles?`, `checks?`, `artifacts?`, `risk?` | 写入会话所属执行记录（如无执行引擎记录，且 caller 持有该任务，则创建一个 synthesized succeeded execution）。之后可 `taskboard_move` 到 in_review；报告不增加 task version |

## 错误码（ToolError.code）

`unauthorized_actor`（没有调用会话）、`invalid_input`、`not_found`、`version_conflict`、
`workspace_mismatch`、`invalid_transition`、`dependency_blocked`、`forbidden`。
`taskboard_move` 的 done 被拒与持有者冲突都返回 `forbidden`；消息含所需原因（如 held by session …）。

## 协议注入

`src/host/protocol-text.ts` 的 `TASKBOARD_PROTOCOL` 由 host 通过
`ctx.systemPrompt.section({name:"plugin:dsh-kanban-master", order:180, text})` 注入。它是行为契约
（先读后动、先认领、版本冲突只重试一次、不能 done、用户确认才验收），代码闸门独立强制执行；
文本不包含凭据。`npm test` 校验纪律段落存在及 10 个工具全部注册。

## 说明

- 现有 `TaskCenterService` 的 `/command` 是 owner HTTP 面（actor=user）；这些 agent 工具走
  service.store 的 `mutateTask`/`mutate` 并在队列内做持有者/依赖/状态机检查。
- `taskboard_create` 可带 `execution`/`model` 初始值；创建后工具 cannot update 这些 owner 配置。
- M2 没有执行引擎时，`taskboard_execution_report` 的 synthesized execution 是过渡行为，M3 执行器
  承接后应以真实 execution id 为准。
