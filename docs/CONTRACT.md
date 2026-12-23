# Task Center HTTP / SSE / service contract（INT-204）

Base: `http://<DSH host>/kanban-master/api`。响应为 JSON（除 `/events`）。所有响应都带 `ok`；
成功为 `{ "ok": true, ... }`，失败为 `{ "ok": false, "error": "<code>", "message": "..." }`。

账本版本 `schemaVersion: 3`。`revision` 是整本账本的单调提交计数；每个 Task 的 `version` 是
`ifVersion` 用的独立计数，两者不能混用。服务端所有写都在单一串行 `LedgerStore` 写入队列中执行。
当前生产存储为 SQLite（`$DSH_HOME/dsh-kanban-master.sqlite`，WAL 模式）；旧 v3 JSON 账本
`$DSH_HOME/dsh-kanban-master.json` 在首次启动时自动迁移并保留字节备份，详见
[SQLITE-UPGRADE.md](./SQLITE-UPGRADE.md)。

## 1. 鉴权与注册

- 三个前缀（`/kanban-master/api`、`/super-kanban/api`、`/dsh-taskboard`）都以
  `auth: "required"` 注册，并在 handler 入口调用 `ownerAdmission(connection, req, peer)`。
- DSH WebServer 提供的 `peer` 存在时以它为准：`peer.principal.kind === "owner"` 才允许；
  `peer.signal.aborted` 返回 401；其余（含畸形）403，**不会**回退到 `connection.admit`。
- 旧 DSH 不传 `peer` 时，回退 `connection.admit(req)`：`{ peer: { principal: { kind: "owner" } } }`
  才允许；`rejection` 数值会转成状态码（非法/200 → 403）；`peer.signal.aborted` → 401；
  抛错或结构不符 → 403（fail-closed）。
- 所有三个前缀的每一个路由（包括 404/405、兼容层、SSE、POST 命令）都先过鉴权；
  未授权响应为 `401/403 { "ok": false, "error": "unauthorized", "message": "..." }`。
- Cordis 服务：宿主 `apply` 通过 `ctx.provide("taskCenter", service)` 暴露 `TaskCenterService`。
  方法：`init(): Promise<void>`、`ready(): Promise<ledger>`、`snapshot()`、`get revision`、
  `subscribe(listener)`（返回取消函数）、`dispatch(op, payload?, { actorKind? })`、
  `listTasks({status?, workspaceId?})`、`getTask(id)`、`close()`。

## 2. 查询端点

| 方法与路径 | 请求 | 成功响应字段 |
| --- | --- | --- |
| `GET /health` | — | `{ok, revision}` |
| `GET /state` | 可选 `?maintenance=summary`（保留忽略） | `{ok, revision, ledger, workspaces, workspacesKnown}`；`ledger` 为完整 Task Ledger v3（`schemaVersion`, `revision`, `tasks`, …）；`workspaces` 为宿主工作区 `{id,title?,path?}`，`workspacesKnown` 表示宿主是否提供工作区注册表 |
| `GET /tasks` | 可选 `?status=<status>&workspaceId=<id>` 精确过滤；可选 `?limit=<1..500>` / `?cursor=<base64url>` 分页 | 无分页参数：`{ok, revision, tasks: TaskV3[]}`（兼容旧响应）。带 `limit` 或 `cursor`：`{ok, revision, tasks: TaskV3[], total, nextCursor}`；`limit` 默认 50，`nextCursor` 在最后一页为 `null` |
| `GET /tasks/:id` | id 需 URL 编码 | `{ok, revision, task: TaskV3}` |
| `GET /changes` | `since=<revision>`（必填，非负整数） | `{ok, revision, resync, tasks, deleted, dependencyBlocks?}`：返回净变化的任务 upsert、物理删除 id，以及门禁阻塞列表；`resync:true` 表示 since 与当前 revision 间存在不可增量内容（如 settings / 顶层层变更）或历史不可用，调用方应回退 `GET /state` |
| `GET /events` | 可选 `?since=<revision>` 或 `Last-Event-ID` 头 | `text/event-stream`，见 §4 |

`/tasks` 的未知 `status`、非法 `limit`/`cursor` 返回 `400 invalid-input`；`/changes` 缺少或非法
`since` 返回 `400 invalid-input`；不存在的任务返回 `404 not-found`。`/changes` 对软删除任务
（`task.delete` 设置 `trashedAt`）作为任务 upsert 返回；仅物理移除出现在 `deleted`。

## 3. 命令端点

`POST /command`，`content-type: application/json`，body `{ "op": "<command>", "payload": { … } }`。
成功 `200 { "ok": true, "data": <见下>, "revision": <提交后 revision> }`。

所有变化的命令要求 `ifVersion`（当前 Task 的 `version` 整数）。不匹配时返回
`409 { "ok": false, "error": "revision-conflict" }`，且不写入（错误对象另含 `message`；
文本具体内容不在契约保证范围内）。成功时 task `version` 增加 1（`task.move` 对相同状态的
幂等请求除外），`updatedAt` 更新。

| `op` | `payload` 字段 | data |
| --- | --- | --- |
| `task.create` | `title`（必填，非空）；`description?`、`prompt?`（string）；`workspaceId?`（默认 `"inbox"`）；`status?` ∈ `backlog|todo`（默认 `backlog`）；`priority?` ∈ `P0..P3`（默认 P2）；`tags?: string[]`；`origin?` ∈ Task v3 origin（默认 manual）；可选执行配置 `model?`、`presetId?`、`permission?`、`isolation?`、`subagent?`（`codex \| claude-code \| null`）、`execution?` | 新 TaskV3（`schemaVersion:3`, `version:1`, `createdBy/updatedBy:{kind:"user"}`, 空 `comments`/`executions`） |
| `task.update` | `id`, `ifVersion`, `patch`（对象）。可更新字段：`title`, `description`, `prompt`, `priority`, `tags`, `dueDate`, `notes`, `acceptanceCriteria`, `projectId`, `blocked`, `blockedBy`, `waitingForHuman`, `waitingReason`, `lockedFields`, `origin`, `attention`, `completionBasis`, `permission`；仅 user 可改 `model`, `presetId`, `isolation`, `subagent`, `execution`（校验 provider/model、cron/runAt、subagent 为 `codex|claude-code|null`）。`patch.status` 不允许（用 `task.move`）。`blockedBy` 会校验同 workspace、自引用、重复、缺失、环 | 更新后的 TaskV3 |
| `task.move` | `id`, `ifVersion`, `to`（Task v3 status）；可选服务调用可传 `{actorKind:"user"|"agent"|"system"}`（HTTP 端点固定视为 `user`） | 移动后的 TaskV3。状态机见 `task-v3.ts`：`backlog→todo|canceled`、`todo→in_progress|backlog|canceled`、`in_progress→in_review|todo|canceled`、`in_review→in_progress|todo|done|canceled|archived`、`done→archived|todo`、`canceled→archived|todo`、`archived→∅`。`done` 只有 `actorKind:"user"` 可以设置 |
| `task.claim` | `id`, `ifVersion`, `workspaceId`, `sessionId` | claim 后的 TaskV3。只有同 workspace 的 `todo` 可以 claim；已有他人 claim → 409 `claim-held` |
| `task.comment_add` | `id`, `ifVersion`, `body`（非空）；可选 `sessionId`（agent 调用时）；可选 `bumpVersion`（默认 true；false 时写入但不升 version，给详情会话收口） | 更新后的 TaskV3（`comments` 追加 `{id, body, author, createdAt}`） |
| `task.checklist` | `id`, `ifVersion`, `action`（`add`/`check`/`uncheck`）；`items?`（add，1..10 条 ≤200 字）、`itemId?`（check/uncheck）、`note?`（≤400）；可选 `bumpVersion`（默认 true） | 更新后的 TaskV3；勾选不会改变 status，archived 不可写 |
| `task.delete` | `id`, `ifVersion` | 软删除后的 TaskV3：设置 `trashedAt`（不物理删除） |
| `task.restore` | `id`, `ifVersion` | 从回收站恢复：清 `trashedAt`，version+1；未删除→400 invalid-input |
| `task.accept` | `id`, `ifVersion`, `confirmUnchecked?` | 人验收：in_review→done；未勾清单需 confirmUnchecked:true；写 accepted/reportExecutionId 审计 |
| `task.reject` | `id`, `ifVersion`, `reason` | 人退回：in_review→in_progress；写 review.lastRejectionReason 与 history；下一次执行 prompt 带上它 |
| `task.release` | `id`, `ifVersion` | 释放 in_progress 的 claim → todo（清 claimedBy） |
| `task.retry_continue` | `id`, `ifVersion` | 仅最近 execution failed/interrupted/canceled：重置 retry budgets、清 waitingForHuman、version+1；若 engine 已装配则 engine.retry |
| `task.execution_report` | `id`, `ifVersion`, `summary`, optional `changedFiles[]`, `checks[]`, `artifacts[]`, `risk` | 写最新 execution.report，version+1；无 execution→409 conflict |
- `taskboard_execution_report` agent tool 新增可选 `taskId`：同一 session 持有多个任务时显式指定目标（仍要求 `claimedBy === sessionId`；未指定时沿用原选法）。
| HTTP `GET /kanban-master/api/export` | `format`（json/csv） | 下载导出（JSON 信封 / 只读 CSV 摘要） |
| HTTP `POST /kanban-master/api/import/preview` | `input`（Kanban Master 导出 JSON 或 v3 台账备份）, `mode`（merge/replace）, 可选 `workspaceMap`（导入工作区 ID → 本机已有工作区 ID） | 不写入，检查 `preview.ok`；成功返回 incomingTasks/added/updated/unchanged/removedCount/attachmentsOmitted/workspaces（各工作区任务数）/missingWorkspaces（宿主提供工作区列表时，本机不存在的工作区）；`workspaceMap` 在 diff 前重写任务 `workspaceId` 并清除旧 `workspacePath`/`workspaceTitle` |
| HTTP `POST /kanban-master/api/import/apply` | 同上（含可选 `workspaceMap`） | 应用导入（merge/replace），返回 added/updated/unchanged + backup 路径；owner-only |
| `workspace.create` | `path`（必填）, `title?` | 仅用户。调用宿主 `workspaceRegistry.create(path, title)` 注册新工作区；返回 `{workspace:{id,title?,path?}}`；宿主未提供注册表→501 `not-configured` |
| `workspace.reassign` | `from`, `to`（不同非空工作区 ID） | 仅用户。把 `from` 工作区的全部任务移到 `to`：version+1、清除旧 `workspacePath`/`workspaceTitle`、history 追加 `workspace_reassigned`，同步迁移 `settings.progressPolicies[from]` 与执行组 `workspaceId`；存在排队/运行任务→409；返回 `{moved, from, to}` |
| `workspace.remove` | `workspaceId` | 仅用户。把该工作区所有未删除任务软删除移入回收站（`trashedAt`、version+1、`updatedBy:{kind:"user"}`），把 `workspaceId` 追加进 `settings.dismissedWorkspaces`（用于隐藏无活跃任务的已移除项目），并在 `settings.dismissedWorkspaceRecords` 记录 `{workspaceId,title?,path?,removedAt,removedTasks,taskIds}` 供回收站展示与恢复，同时删除 `settings.progressPolicies[workspaceId]`；存在排队/运行任务→409；返回 `{workspaceId, removed}`（已删除任务不计数） |
| `workspace.restore` | `workspaceId` | 仅用户。从 `dismissedWorkspaces`/`dismissedWorkspaceRecords` 移除该工作区，恢复由该次 `workspace.remove` 移入回收站的任务（`taskIds` 中仍处于回收站的任务清除 `trashedAt`、version+1）；之前已在回收站的任务保持不变；返回 `{workspaceId, restored}` |
| `group.create` | `title`, `policy`, `workspaceId`（推荐：快照该工作区全部未删除/未取消/未归档任务）或 `taskIds[]`，`maxConcurrency?`, `gateOn?`, `onFailure?` | 创建 ExecutionGroup 写入 ledger.settings.executionGroups；带 `workspaceId` 时记录 workspaceId |
| `group.update` | `id`, `patch`（title/taskIds/maxConcurrency/gateOn/onFailure/paused） | 更新持久组字段 |
| `group.cancel` | `id` | 设置 paused + cancelledAt |
| `group.plan` | — | 返回 planGroups 当前规划（state/progress/dispatch/running/blocked） |
| `progress.preview` | `workspaceId` | 返回进行中可接管任务与已排队项，含 `id` 与 `version` |
| `progress.update` | `workspaceId`, `policy`, `confirmed?` | 仅用户。`serial` 或 `parallel` 需传预览的有序 `{id, version}` 列表（允许空），已变化则 409；`manual` 暂停自动队列。策略保存在 `settings.progressPolicies` |
| `execution.start` | `id`, `ifVersion?`, `promoteBacklog?` | 执行任务；待规划卡需要 `promoteBacklog: true` 和 `ifVersion`，转待办与入队为同一事务。已有执行会话时优先复用；任务指定的 `subagent` 改变时改为新建会话。依赖未满足→409 `dependency_blocked`；引擎未装配→501 `not-configured`。模型优先级：任务 → 统一设置 → DSH 默认模型。普通 `task.move` 只改状态；开启自动调度的工作区会在提交后检查进行中任务 |
| `git.merge` | `id` | 把已准备的 worktree/镜像分支按仓库合并回主工作区（--no-ff；脏树/冲突逐仓返回，不改写） |
| `git.cleanup` | `id` | 清理已准备的 worktree/镜像（脏 worktree 拒绝）；成功后清 task.branch/branches/repos |
| `backup.list` | — | 返回 `backupDir` 与按路径排序的 `.bak.json` + `.bak.sqlite` 备份路径 |
| `backup.restore` | `file`（必须在 backupDir 内的 `.bak.json` 或 `.bak.sqlite`） | 用备份恢复账本并递增 revision；拒绝存在 queued/running 执行的任务；恢复后暂停未结束执行组并中断旧执行记录；非法路径→400 |
| `execution.stop` / `execution.retry` / `execution.resume` | `executionId` | 停止 / 重试失败、中断或取消的执行 / 按检查点续跑。重试和续跑均新增执行记录并优先复用上次执行会话 |

### 错误码

| HTTP | `error` | 含义 |
| --- | --- | --- |
| 400 | `invalid-input` / `unknown-command` / `invalid-json` | 字段/命令/JSON 不合法 |
| 400 | `blocker-self` / `blocker-duplicate` / `blocker-missing` / `blocker-cross-workspace` / `blocker-cycle` | `blockedBy` 校验失败 |
| 401 | `unauthorized` | 登录态失效或 peer 已中止 |
| 403 | `unauthorized` | 非 owner / 没有 admission |
| 403 | `claim-cross-workspace` | 跨 workspace claim |
| 404 | `not-found` | 任务不存在或路径未知 |
| 405 | `method-not-allowed` | 已知路径的不支持方法 |
| 409 | `revision-conflict` | `ifVersion` 已过期（无写入） |
| 409 | `invalid-transition` / `human-only-done` / `claim-invalid-status` / `claim-held` | 状态机/人工验收/claim 规则拒绝 |
| 413 | `payload-too-large` | POST body 超过 1 MB |
| 500 | `internal` | 未预期错误（不泄露内部信息） |

`task.update` 的 `actorKind` 仅出现在服务调用（工具）中；HTTP 端点始终按当前 DSH owner
（`user`）处理。`applyAgentProposal` 的锁定字段跳过与 `done→in_review` 规则由后续工具层复用。

## 4. SSE `/events`

- `Content-Type: text/event-stream; charset=utf-8`，`Cache-Control: no-cache, no-transform`，
  每 15 秒一条注释 `: keepalive`。
- 每个事件带 `id: <ledger revision>`（`hello` 没有 id），`data` JSON 带 `revision`。
- 连接事件：
  1. `event: hello` data `{revision}`（当前 revision）；
  2. 若 `since`/`Last-Event-ID` 缺省、或与当前 revision 不同：**一次** `event: snapshot`
     data `{revision, resync}`，id 为当前 revision；`resync` 表示 cursor 落后或缺失。
  3. 若 cursor 已等于当前 revision：只有 `hello`，不重复 snapshot/change（幂等重连）。
- 之后每次账本提交：`event: change` data `{revision}`，id 为新 revision；只发送递增 revision，
  不会重发同 revision 的事件。
- cursor 来自 `?since=<非负整数>`，否则 `Last-Event-ID` 头。客户端收到 `snapshot`（或旧 cursor 触发
  重连快照）后应 `GET /state` 取完整账本；收到 `change` 可带当前 revision 调
  `GET /changes?since=<旧 revision>` 增量 patch 变化任务（`resync:true`、请求失败或事件缺口时回退
  `GET /state`）。事件本身不含全量 tasks；旧客户端继续在 `change` 后 `GET /state` 仍保持兼容。
- 断线重连带原 cursor：同 revision 不重复事件；旧 cursor 得到一次最新 snapshot；新 cursor
  （大于当前）按缺省得到 snapshot 并 `resync:true`。客户端可随时重新 `GET /state` 自愈。

## 5. 旧前缀兼容（过渡期，只读降级）

- `GET /super-kanban/api/state`：`200 {ok:true, compatibility:{mode:"read-only",via:"task-center"},
  ...ledger sections, settings: settings.superKanban, revision, tasks: [旧 SK 形状投影]}`。
- `GET /dsh-taskboard/state`：`200 {schemaVersion:1, revision, compatibility:{mode:"read-only"},
  ...ledger sections, settings: settings.taskboard, tasks:[旧 TB 形状投影 + urgency]}`。
- 响应头 `x-task-center-compat: read-only`。只投影关键读路径 `/state`；投影含 v3 字段但
  **不是旧客户端完整 API 兼容**（旧写路径、其它旧路由未实现）。旧客户端只应作只读查看看板。
- 旧前缀的写请求（非 GET）返回 `405 {ok:false,error:"read-only-compat"}`；其它路径 404。
  写操作请使用 `POST /kanban-master/api/command`。
- 兼容层与主路由共享同一 owner 鉴权；未授权为 401/403。

## 6. 兼容与实现限制（当前）

- SQLite 账本路径 `$DSH_HOME/dsh-kanban-master.sqlite`（伴随 `-wal`/`-shm`）；旧 v3 JSON 路径
  `$DSH_HOME/dsh-kanban-master.json` 仅在首次启动自动迁移时读取。自动迁移、备份与回滚见
  `docs/SQLITE-UPGRADE.md`；旧插件源账本迁移见 `docs/MIGRATION.md`。
- `/tasks` 无分页参数时仍返回全部匹配任务（兼容旧调用方）；大任务量调用方应使用 `limit`/`cursor` 分页或增量 `/changes`。
- `GET /state` 保留完整账本响应（含 settings/scans 等）作为兼容与自愈入口；SSE 客户端默认使用增量 `/changes`。
- SQLite 备份为 `.bak.sqlite`（默认自动备份最小间隔 5 分钟，保留最近 8 份；导入和恢复前强制生成）；
  旧 `.bak.json` 仍可列出和恢复。账本恢复和导入都会拒绝覆盖活动执行，并在恢复后暂停未结束执行组。
- `taskCenter` 服务默认对同一进程的其他 Cordis 插件可见；跨进程/HTTP 均须走 owner 鉴权。
