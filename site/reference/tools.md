# Agent 工具

在 DSH 会话中，Kanban Master 注册 10 个使用 `kanban_` 前缀的工具。它们覆盖任务查询、创建、编辑、状态流转、评论、验收清单、软删除和执行报告。

调用方必须是带会话 ID 的 Agent；写入会以 `{ kind: "agent", sessionId }` 记录到 `createdBy` / `updatedBy` / 评论作者等字段。修改任务前先读卡，避免覆盖用户刚在界面保存的内容。

## 工具总览

| 工具名 | 作用 |
| --- | --- |
| `kanban_list` | 按项目、状态和紧急程度筛选任务，返回轻量摘要（含版本、阻塞、认领人、评论数和清单进度），默认不显示回收站任务。 |
| `kanban_get` | 读取单个任务的完整详情，包括描述、执行提示词、依赖、评论、执行记录、清单和当前版本。 |
| `kanban_create` | 创建任务：设置标题、所属项目、紧急程度，以及描述、提示词、前置依赖、初始状态、清单和可选的执行配置。 |
| `kanban_update` | 按 `ifVersion` 乐观锁修改任务字段（标题、描述、提示词、紧急程度、阻塞、等待人工、依赖等）；不能修改状态。 |
| `kanban_move` | 将任务移到目标状态；`todo → in_progress` 即认领任务，会校验工作区与依赖；Agent 不能将任务移到 `done`。 |
| `kanban_comment_add` | 原子追加一条评论，不需要预先读取版本，也不会覆盖其他人的修改。 |
| `kanban_comments` | 按时间从旧到新读取任务评论，了解最新需求和用户反馈。 |
| `kanban_delete` | 按 `ifVersion` 将任务软删除到回收站；记录不会被物理删除。 |
| `kanban_checklist` | 管理验收清单（DoD）：追加条目、带证据备注勾选或取消勾选。勾完不会自动完成任务。 |
| `kanban_execution_report` | 为当前会话执行或持有的任务提交结构化执行报告（摘要、改动文件、检查结果、产物、风险）。 |

## 调用约定

- **任务状态**：`backlog`、`todo`、`in_progress`、`in_review`、`done`、`canceled`、`archived`。
- **紧急程度与优先级**：`urgent → P0`、`normal → P1`、`relaxed → P3`。部分既有任务可能是 `P2`。
- **乐观锁**：`kanban_update`、`kanban_move`、`kanban_delete`、`kanban_checklist` 必须传 `ifVersion`（通常是最近一次 `kanban_list` / `kanban_get` / 写操作返回的 `version`）。版本不一致会返回 `version_conflict`，不会写入。`kanban_comment_add` 和 `kanban_execution_report` 不需要 `ifVersion`。
- **持有校验**：`kanban_move`、`kanban_delete`、`kanban_checklist` 会检查任务是否在回收站、是否正在排队执行、是否被其他会话认领；不满足时返回 `forbidden`。其他写操作也会各自校验任务是否在回收站或正在执行。
- **错误格式**：失败消息以 `Error: <code>: <detail>` 开头，模型可以按错误码分支处理。
- **所有权边界**：`done` 只能由用户验收；`execution`、`model`、`subagent`、`presetId`、`isolation`、`permission` 等执行配置由任务所有者管理，Agent 创建时可以设置初始值，之后不能通过 `kanban_update` 修改。

## 工具详情

### `kanban_list`

**作用**：列出看板任务，用于在开始工作前找到当前项目里可认领的待办任务。返回轻量摘要，不包含 `description` 和 `prompt`；需要完整内容时再调用 `kanban_get`。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `workspaceId` | `string` | 否 | 按项目筛选。可传 DSH 工作区 ID，或该项目对应的目录路径（宿主机通过工作区注册表解析为 ID）。 |
| `status` | `string` | 否 | 按精确状态筛选：`backlog` / `todo` / `in_progress` / `in_review` / `done` / `canceled` / `archived`，其他值返回 `invalid_input`。 |
| `urgency` | `string` | 否 | 按紧急程度筛选：`urgent` / `normal` / `relaxed`，分别匹配 `P0` / `P1` / `P3`。 |
| `includeTrashed` | `boolean` | 否 | 是否包含已软删除的任务，默认 `false`。 |

**返回**：`{ revision, tasks }`。每个任务摘要包含 `id`、`title`、`status`、`priority`、`urgency`、`version`、`workspaceId`、`blocked`、`waitingForHuman`、`waitingReason`、`claimedBy`、`trashedAt`、`commentCount`、`checklist: { done, total }`。

**说明**：只读操作，不需要 `ifVersion`。未传筛选条件时返回所有未删除任务。

### `kanban_get`

**作用**：读取单个任务的完整记录，在认领或执行前核对描述、提示词、依赖、评论、历史执行、清单和版本。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |

**返回**：`{ task }`，即完整的 Task v3 对象（含 `version`、`status`、`priority`、`blockedBy`、`comments`、`executions`、`checklist`、`execution`、`model`、`subagent` 等字段）。

**说明**：只读操作。任务不存在或已在回收站时返回 `not_found`。

### `kanban_create`

**作用**：在指定项目下创建新任务。适合把需要跟踪和验收的工作登记到看板，不要把琐碎请求都建成任务。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `title` | `string` | 是 | 简洁的祈使句标题，建议 1..200 字符，不能为空。 |
| `workspaceId` | `string` | 是 | 任务所属项目：DSH 工作区 ID 或项目目录路径。 |
| `urgency` | `string` | 是 | 紧急程度：`urgent`（红，P0）/ `normal`（紫，P1）/ `relaxed`（蓝，P3）。 |
| `description` | `string` | 否 | 任务说明（纯文本）。 |
| `prompt` | `string` | 否 | 给执行 Agent 的补充执行提示词。 |
| `blockedBy` | `string[]` | 否 | 前置任务 ID 列表。必须属于同一项目，不能包含自身或重复项，不能形成循环依赖。 |
| `status` | `string` | 否 | 初始状态，只能是 `todo`（默认）或 `backlog`（未批准执行）。 |
| `checklist` | `string[]` | 否 | 验收清单（DoD）条目文本，最多 30 条，每条非空且不超过 200 字符。 |
| `waitingForHuman` | `boolean` | 否 | 是否等待人工处理。 |
| `waitingReason` | `string` | 否 | 等待人工处理的原因；不要写入凭据、密钥等敏感信息。 |
| `execution` | `object` | 否 | 执行配置（所有者配置）。`mode` 只能是 `claim` 或 `scheduled`；`scheduled` 时 `cron`（五段式表达式）与 `runAt`（时间戳或日期字符串）必须且只能二选一；`periodicCompletion` 可选 `spawn` 或 `rearm`。 |
| `model` | `object` | 否 | 固定执行模型，格式 `{ provider, model, reasoningEffort? }`，`provider` 与 `model` 必须为非空字符串。 |
| `permission` | `string` | 否 | 执行权限：`read-only` / `workspace-write` / `danger-full-access`。 |
| `isolation` | `string` | 否 | 执行隔离方式：`none` / `worktree`。 |
| `subagent` | `string` | 否 | 委派给指定子智能体执行：`codex` / `claude-code`。 |
| `presetId` | `string` | 否 | Agent 预设 ID，最长 100 字符。 |

**返回**：`{ task, revision }`。新任务 `version` 为 `1`，`createdBy` / `updatedBy` 为当前 Agent 会话；未指定 `status` 时默认 `todo`。

**说明**：参数缺失、枚举非法、依赖不合法（自身 / 重复 / 不存在 / 跨项目 / 循环）或执行配置非法时返回 `invalid_input`。`execution`、`model`、`permission`、`isolation`、`subagent`、`presetId` 创建后归所有者管理。

### `kanban_update`

**作用**：按乐观锁修改任务内容字段。只能修改传入的字段；不会改变任务状态（状态流转请用 `kanban_move`）。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |
| `ifVersion` | `number` | 是 | 已读取的任务版本；与当前版本不一致时返回 `version_conflict`。 |
| `title` | `string` | 否 | 新标题，不能为空字符串。 |
| `description` | `string` | 否 | 新任务说明。 |
| `prompt` | `string` | 否 | 新执行提示词。 |
| `urgency` | `string` | 否 | 新紧急程度：`urgent` / `normal` / `relaxed`。 |
| `blocked` | `boolean` | 否 | 阻塞标记（当前无法继续推进）。与 `waitingForHuman` 相互独立。 |
| `blockedBy` | `string[]` | 否 | 替换前置任务 ID 列表；校验规则同创建（同项目、不能自依赖 / 重复 / 缺失 / 跨项目 / 循环）。 |
| `waitingForHuman` | `boolean` | 否 | `true` 标记等待人工处理；`false` 清除等待状态及等待原因。与 `blocked` 相互独立。 |
| `waitingReason` | `string` | 否 | 等待人工的原因，建议不超过 500 字符；不要写入凭据。 |
| `permission` | `string` | 否 | 执行权限。工具签名保留该参数，但当前服务端将 `permission` 视为用户专用执行字段，Agent 传入会返回 `invalid_input`。 |

**返回**：`{ task, revision }`，任务 `version` 加 1。

**说明**：

- 至少传入一个可编辑字段，否则返回 `invalid_input`。
- 显式传入 `model` 或 `execution` 会立即返回 `invalid_input`（`model and execution are owner-only configuration and cannot be changed by an agent`）。`subagent`、`presetId`、`isolation` 不在 `kanban_update` 的可编辑参数中；绕过工具直接调用服务接口时，服务端同样会拒绝 Agent 修改执行配置字段。
- 任务在回收站时返回 `invalid_input`；修改 `blockedBy` 时，如果任务正在排队或执行，会被拒绝（`invalid_input`）。
- 版本过期返回 `version_conflict`：重新 `kanban_get` 后基于最新内容合并，再用新的 `ifVersion` 重试。

### `kanban_move`

**作用**：把任务移动到另一个状态。`todo → in_progress` 表示认领任务并开始执行；从 `in_progress` 移出会释放认领。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |
| `status` | `string` | 是 | 目标状态：`backlog` / `todo` / `in_progress` / `in_review` / `done` / `canceled` / `archived`。 |
| `ifVersion` | `number` | 是 | 已读取的任务版本；不一致返回 `version_conflict`。 |
| `archiveSessions` | `boolean` | 否 | 保留用于兼容；当前版本不会归档会话，传入无额外效果。 |

**返回**：`{ task, revision }`，任务 `version` 加 1。

**说明**：

- 目标为 `done` 时返回 `forbidden`：`done` 只能由用户验收，Agent 应将任务移到 `in_review` 等待验收。
- 从 `todo` 认领到 `in_progress` 时依次校验：任务不在回收站 / 未排队 / 未被其他会话持有；任务未标记 `blocked`；调用会话的工作区（由 DSH 会话 `cwd` 解析）与任务 `workspaceId` 一致，否则返回 `workspace_mismatch`；前置任务必须全部达到 `done` / `archived`，否则返回 `dependency_blocked`；等待人工处理时返回 `forbidden`。
- 其他状态转换遵循状态机，不允许的转换返回 `invalid_transition`。
- 已在 `in_progress` 的任务只能由认领会话操作；停止执行或交接前不要随意释放认领。

### `kanban_comment_add`

**作用**：给任务追加一条评论，用于记录进展、说明改动或回复用户最新要求。评论在串行写队列中原子追加，不会覆盖并发修改。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |
| `body` | `string` | 是 | 评论正文，长度 1..4000 字符，去除空白后不能为空。 |

**返回**：`{ comment, task: { id, version }, revision }`。`comment` 包含 `id`、`body`、`author: { kind: "agent", sessionId }`、`createdAt`、`version`（追加前的任务版本）；任务的 `version` 会加 1。

**说明**：不需要 `ifVersion`。任务不存在或在回收站时返回 `not_found`。追加评论不会覆盖其他人的修改，但仍会使任务 `version` 增加 1。

### `kanban_comments`

**作用**：读取任务的全部评论，按时间从旧到新排列。开始执行前先读评论，因为用户的补充要求通常写在这里。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |

**返回**：`{ comments }`。每条评论包含 `id`、`body`、`author`、`createdAt`、`version`。

**说明**：只读操作。任务不存在或在回收站时返回 `not_found`。

### `kanban_delete`

**作用**：将任务移入回收站（设置 `trashedAt`）。这是软删除，记录仍保留，可由用户在界面恢复。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |
| `ifVersion` | `number` | 是 | 已读取的任务版本；不一致返回 `version_conflict`。 |

**返回**：`{ task, revision }`，`task.trashedAt` 被设置，`version` 加 1。

**说明**：不会物理删除记录。已在回收站、正在排队执行，或处于进行中且被其他会话持有的任务返回 `forbidden`。

### `kanban_checklist`

**作用**：管理任务验收清单（DoD）。支持新增条目、带证据备注勾选条目、取消勾选；所有操作都需要 `ifVersion`。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `string` | 是 | 任务 ID。 |
| `action` | `string` | 是 | 操作类型：`add` / `check` / `uncheck`。 |
| `ifVersion` | `number` | 是 | 已读取的任务版本；不一致返回 `version_conflict`。 |
| `items` | `string[]` | 否 | `action=add` 时必填：要追加的条目文本，每次 1..10 条，每条 1..200 字符；清单总条目上限 30 条。 |
| `itemId` | `string` | 否 | `action=check` / `uncheck` 时必填：清单条目 ID（以 `ch_` 开头）。 |
| `note` | `string` | 否 | `action=check` 时记录的证据备注，去除空白后保存，超过 400 字符会截断为 400 字符；`uncheck` 时清空备注。 |

**返回**：`{ task: { id, version }, checklist, done, total, revision }`。`checklist` 为更新后的完整清单，每项包含 `id`、`text`、`checked`，已勾选项还包含 `checkedBy`、`checkedAt`、`note?`；`done` 为已勾选数，`total` 为总数。任务 `version` 加 1。

**说明**：

- 勾选条目只记录验收证据，**不会**把任务标为完成；`done` 仍是用户专属操作。
- `archived` 任务不可修改，返回 `invalid_transition`；回收站、排队中或被其他会话持有的任务返回 `forbidden`。
- 条目 ID 不存在返回 `not_found`；`action` 非法、`items` 为空或超限、`itemId` 缺失返回 `invalid_input`。

### `kanban_execution_report`

**作用**：为当前会话正在执行或持有的任务提交结构化执行报告。把摘要、改动文件、检查结果、产物和剩余风险记录到执行记录中，供用户验收时核对。

**调用参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `taskId` | `string` | 否 | 当当前会话持有多个任务时，指定要报告的任务 ID。 |
| `summary` | `string` | 是 | 做了什么，去除空白后长度 1..2000 字符。 |
| `changedFiles` | `string[]` | 否 | 改动的文件路径列表，最多 50 项，每项最多 300 字符；默认 `[]`。 |
| `checks` | `string[]` | 否 | 验证方式和结果，最多 50 项，每项最多 2000 字符；默认 `[]`。 |
| `artifacts` | `string[]` | 否 | 值得验收的产物（报告、截图、路径等），最多 30 项，每项最多 500 字符；默认 `[]`。 |
| `risk` | `string` | 否 | 已知剩余风险或后续事项，最多 2000 字符。 |

**返回**：`{ taskId, executionId, report, revision }`。`report` 包含规范化后的 `summary`、`changedFiles`、`checks`、`artifacts`，以及可选的 `risk`。

**说明**：

- 查找顺序：① 当前会话拥有的 `running` 执行记录（可用 `taskId` 过滤）；② 当前会话最近一次 `succeeded` 执行记录，或当前会话持有且最近执行属于本会话的任务；③ 当前会话通过 `claimedBy` 持有的未删除、未归档任务，此时会创建一条 `outcome: "succeeded"` 的合成执行记录（ID 形如 `e_report_<10位十六进制>`）。
- 都找不到时返回 `forbidden`，需要先认领任务或从执行会话中提交。
- 再次提交会用新报告覆盖旧报告；提交报告不会增加任务 `version`，但会更新 `updatedAt`。
- 提交后再用 `kanban_move` 将任务移到 `in_review`，由用户验收。

## 常见错误码

| 错误码 | 含义 | 建议处理 |
| --- | --- | --- |
| `unauthorized_actor` | 调用上下文没有 Agent 会话 ID。 | 只能在 DSH Agent 会话中调用。 |
| `invalid_input` | 参数缺失、枚举非法、长度或格式不符、无字段可更新，或 Agent 尝试修改仅用户可改的执行字段。 | 对照参数表修正后重试，不要改用非法值绕过。 |
| `not_found` | 任务或清单项不存在，或任务已在回收站。 | 用 `kanban_list` / `kanban_get` 确认 ID 与状态。 |
| `version_conflict` | `ifVersion` 与当前任务版本不一致，本次未写入。 | 重新读取任务，比较变化，再用最新 `ifVersion` 重试。 |
| `workspace_mismatch` | 认领时调用会话的工作区与任务所属项目不一致。 | 切换到对应项目的工作区，或在任务所属项目中操作。 |
| `invalid_transition` | 状态机不允许该转换，或任务已归档不可修改。 | 先检查当前状态和允许的流转。 |
| `dependency_blocked` | 前置任务尚未完成。 | 先完成前置依赖，不要跳过依赖直接认领。 |
| `forbidden` | 任务在回收站、排队执行中、被其他会话持有、已阻塞、等待人工处理、试图改为 `done`，或没有可报告的任务。 | 检查任务归属与权限；`done` 留给用户验收。 |

## 典型工作流

1. `kanban_list` 找到当前项目的 `todo` 任务，`kanban_get` 和 `kanban_comments` 阅读完整上下文。
2. 用 `kanban_move`（目标 `in_progress`）认领任务；过程中用 `kanban_comment_add` 记录进展、用 `kanban_checklist` 补充和勾选验收项。
3. 完成后调用 `kanban_execution_report` 提交摘要、改动文件、检查结果、产物和风险。
4. 用 `kanban_move` 将任务移到 `in_review`，等待用户在界面验收并标记 `done`。
