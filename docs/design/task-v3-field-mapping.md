# 统一任务模型 v3：字段映射表（INT-002）

- 日期：2026-12-20
- 来源快照：
  - Super Kanban `state.json`（version 2）的 task 顶层字段（38 个）
  - dsh-taskboard `TaskRecord`（0.10.6，`src/shared/protocol.ts`）的顶层字段（34 个）
- 规范：[task-v3.schema.json](../../schema/task-v3.schema.json) · 类型：[task-v3.ts](../../src/shared/task-v3.ts) · 决策：[ADR-0001](../adr/0001-unified-task-v3.md)

> 映射原则：**不静默丢弃任何字段**。能直接保留的同名保留；语义转换的写入 v3 字段，原值保存在 `legacyRefs` / `legacy`；暂时没有统一归位的旧账本段落到 `legacy` 或同名的 v3 顶层载体，后续迁移（INT-202）逐项消费。

## 1. 公共规则

| 规则 | 说明 |
| --- | --- |
| `schemaVersion` | 每个 v3 任务固定为 `3`。 |
| 时间 | Super Kanban 的 ISO 字符串转 epoch 毫秒（`Date.parse`）；dsh-taskboard 已是毫秒，原样。 |
| ID | 保留原 `id`（`t_…` 与 `t-…` 均可）；原系统/原状态/原优先级/原 version 进 `legacyRefs[]`。新任务统一使用 `t-…` 风格（不依赖前缀语义）。 |
| 默认值（来自 Super Kanban 时） | `description:""`、`prompt:""`、`blocked:false`、`version:1`、`comments:[]`、`executions:[]`；`createdBy/updatedBy` 缺省 `{kind:"system"}`。 |
| 默认值（来自 dsh-taskboard 时） | `tags:[]`、`lockedFields:[]`、`progress:null`、`creationSource:"taskboard"`。 |
| `version` | 任务级 `ifVersion`；账本级 `revision`。两者是**不同的数字**，不能混用（见 ADR）。 |

### 1.1 状态映射（Super Kanban → v3）

| SK `status` / 条件 | v3 `status` | 额外处理 |
| --- | --- | --- |
| `backlog` | `backlog` | 原值进 `legacyRefs[].status` |
| `in_progress` | `in_progress` | 原值进 `legacyRefs[].status` |
| `blocked` | `in_progress` | `blocked: true`；原值进 `legacyRefs[].status` |
| `done` 且 `completionBasis === "user"` | `done` | 是人工验收过的完成 |
| `done` 且 `completionBasis !== "user"` | `in_review` | AI/规则判定的“完成”只是待确认；保留 `completionBasis` 与判断依据 |
| `archived: true`（任意 status） | `archived` | 先按上表映射原状态写入 `archivedFromStatus`；原 `archived` 状态进 `legacyRefs` |

dsh-taskboard 的 7 个 `status` 原样保留（`backlog|todo|in_progress|in_review|done|canceled|archived`），不改写。

### 1.2 优先级映射

| 旧值 | v3 `priority` |
| --- | --- |
| dsh-taskboard `urgency: urgent` | `P0` |
| dsh-taskboard `urgency: normal` | `P1` |
| dsh-taskboard `urgency: relaxed` | `P3` |
| Super Kanban `priority: P0–P3` | 原样 |
| dsh-taskboard `urgency` 的其他/未知值 | `P2`（并在迁移报告中列出该行） |

`urgency` 原文保存在 `legacy.urgency` / `legacyRefs[].urgency`，不丢。

## 2. Super Kanban 任务顶层字段（38/38）

| SK 字段 | v3 目标 | 说明 |
| --- | --- | --- |
| `id` | `id` | 保留 |
| `title` | `title` | 原样 |
| `status` | `status`（+`blocked`/`archivedFromStatus`） | 按 §1.1；原值进 `legacyRefs[].status` |
| `priority` | `priority` | 原样 P0–P3 |
| `tags` | `tags` | 原样 |
| `origin` | `origin` + `originEdited` + `legacy` | `auto→session`；`manual→manual`；`auto+edited→session` 且 `originEdited:true`；原值进 `legacy.superKanbanOrigin` |
| `creationSource` | `creationSource` | 原样（如 `rules`/`llm`/`manual`） |
| `workspaceId` | `workspaceId` | 原样 |
| `workspaceTitle` | `workspaceTitle` | 原样快照 |
| `workspacePath` | `workspacePath` | 原样快照 |
| `projectId` | `projectId` | 原样，可空 |
| `goal` | `goal` | 原样 |
| `progress` | `progress` | 原样，可空 |
| `acceptanceCriteria` | `acceptanceCriteria` | 原样 |
| `subtasks` | `subtasks` | 原样；**不**并入 `checklist` |
| `evidence` | `evidence` | 原样 |
| `keyFacts` | `keyFacts` | 原样 |
| `issues` | `issues` | 原样 |
| `nextSteps` | `nextSteps` | 原样 |
| `artifacts` | `artifacts` | 原样 |
| `milestones` | `milestones` | 旧字段保留 |
| `sessions` | `sessions` | 原样 |
| `primarySessionId` | `primarySessionId` | 原样 |
| `sessionContext` | `sessionContext` | 原样对象 |
| `ai` | `ai` | 原样对象 |
| `attention` | `attention` | 原样 |
| `review` | `review` | 原样，可空 |
| `completionBasis` | `completionBasis` | 原样；同时用于 §1.1 的 `done` 判定 |
| `lockedFields` | `lockedFields` | 原样 |
| `history` | `history` | 原样 |
| `notes` | `notes` | 原样 |
| `dueDate` | `dueDate` | 原样，可空 |
| `relations` | `relations` | 原样；M2 再规范关系类型 |
| `resolvedIssues` | `resolvedIssues` | 原样 |
| `archived` | `status`（+`archivedFromStatus`） | `true` → `archived`，并保存映射前状态；`false` 不写 |
| `createdAt` | `createdAt` | ISO → epoch ms |
| `updatedAt` | `updatedAt` | ISO → epoch ms |
| `lastActivityAt` | `lastActivityAt` | ms 原样 |
| `id`（已在首行） | — | — |

**补入的 v3 默认字段**（SK 原本没有）：`schemaVersion:3`、`description:""`、`prompt:""`、`blocked`（由状态推导）、`blockedBy:[]`（不写或空数组）、`waitingForHuman/waitingReason` 缺省不写、`version:1`、`comments:[]`、`executions:[]`、`createdBy/updatedBy:{kind:"system"}`、`legacyRefs[]`。

## 3. dsh-taskboard 任务顶层字段（34/34）

| dsh-taskboard 字段 | v3 目标 | 说明 |
| --- | --- | --- |
| `id` | `id` | 保留 |
| `title` | `title` | 原样 |
| `description` | `description` | 原样 |
| `prompt` | `prompt` | 原样 |
| `workspaceId` | `workspaceId` | 原样 |
| `urgency` | `priority` + `legacy.urgency` | 按 §1.2；原值也进 `legacyRefs[].urgency` |
| `status` | `status` | 7 值原样 |
| `blocked` | `blocked` | 原样（标记，不是状态） |
| `blockedBy` | `blockedBy` | 原样 |
| `waitingForHuman` | `waitingForHuman` | 原样（缺省表示推断） |
| `waitingReason` | `waitingReason` | 原样 |
| `execution` | `execution` | 原样对象（mode/cron/runAt…） |
| `model` | `model` | 原样 |
| `isolation` | `isolation` | 原样（`none|worktree`） |
| `presetId` | `presetId` | 原样 |
| `permission` | `permission` | 原样（`read-only|workspace-write|danger-full-access`） |
| `checklist` | `checklist` | 原样；DoD，不并入 `subtasks` |
| `branch` | `branch` | 原样 |
| `branches` | `branches` | 原样对象 |
| `claimedBy` | `claimedBy` | 原样 |
| `claimedAt` | `claimedAt` | 原样 |
| `version` | `version` | 原样 |
| `createdAt` | `createdAt` | 原样（ms） |
| `updatedAt` | `updatedAt` | 原样（ms） |
| `createdBy` | `createdBy` | 原样 actor |
| `updatedBy` | `updatedBy` | 原样 actor |
| `comments` | `comments` | 原样 |
| `executions` | `executions` | 原样 |
| `executionsPruned` | `executionsPruned` | 原样 |
| `spawnedFrom` | `spawnedFrom` | 原样 |
| `trashedAt` | `trashedAt` | 原样 |
| `blockedBy`（已在） | — | — |
| `external` | `external` | 原样对象（外部同步来源） |
| `jira` | `jira` | 原样对象（创建/写回的 Jira issue） |
| `jiraAcceptance` | `jiraAcceptance` | 原样对象 |

**补入的 v3 默认字段**（TB 原本没有）：`schemaVersion:3`、`tags:[]`、`lockedFields:[]`、`progress:null`、`creationSource:"taskboard"`、`origin`（见下）、`legacyRefs[]`、`legacy:{urgency}`。

**`origin` 推导（TB）**：`external` 存在 → `external`；否则 `spawnedFrom` 存在 → `periodic`；否则 `createdBy.kind === "agent"` → `agent`；其余 → `manual`。原 `createdBy.kind` 原样保留在 `createdBy`。

## 4. 派生字段 / 冲突处理

| 场景 | 处理 |
| --- | --- |
| `progress` | 仅在 v3 里保留 SK 的值；有 `subtasks` 时按完成比例推导是 runtime 规则（不写死）。`checklist` 不参与进度。 |
| `done` | 仅 `status === "done"` 且由人工操作（`completionBasis==="user"` 或人类验收记录）保留；agent 工具/调度/AI 永远不能写 `done`（`agentMaySetStatus("done") === false`）。 |
| `blocked` | 独立布尔标记；`blockedBy` 是依赖，不是 blocked 状态。`legacyRefs[].status` 保存 SK 的旧 `blocked` 状态。 |
| 重复任务 | 迁移不按标题自动合并；候选见迁移报告（`dedupeCandidates`）。 |
| 未知/未来字段 | 迁移器记录到 `legacy.unmapped` 并在报告里列出（**不能静默丢弃**）；v3 schema 的 `additionalProperties:false` 保证新字段必须显式设计。 |

## 5. 账本级顶层字段映射（19 + 4 项）

### 5.1 Super Kanban `state.json` v2（19 个顶层字段）

| SK 账本字段 | v3 账本目标 | 说明 |
| --- | --- | --- |
| `version` | `schemaVersion: 3` + `legacy.superKanbanVersion` | 旧 state 版本号不冒充 v3 schema 版本 |
| `savedAt` | `savedAt` | 原样 |
| `tasks` | `tasks` | 每张按 §2 迁移为 Task v3 |
| `settings` | `settings` | 先保留 SK 命名空间（`settings.superKanban`），M2 与 TB settings 合并时逐项映射；不丢原值 |
| `projects` | `projects` | 原样 |
| `ideas` | `ideas` | 原样 |
| `usage` | `usage` | 原样 |
| `scan` | `scan` | 原样 |
| `scanHistory` | `scanHistory` | 原样 |
| `workspaces` | `workspaces` | 原样 |
| `activity` | `activity` | 原样 |
| `ignoredSessions` | `ignoredSessions` | 原样 |
| `suppressedSessions` | `suppressedSessions` | 原样 |
| `reviewSeen` | `reviewSeen` | 原样 |
| `reviewDeferred` | `reviewDeferred` | 原样 |
| `deletedLog` | `deletedLog` | 原样 |
| `recovery` | `recovery` | 原样 |
| `localSources` | `localSources` | 原样 |
| `externalImportExclusions` | `externalImportExclusions` | 原样 |

### 5.2 dsh-taskboard ledger（4 个顶层字段 + 可选 `externalSync`）

| TB 账本字段 | v3 账本目标 | 说明 |
| --- | --- | --- |
| `schemaVersion` | `schemaVersion: 3` + `legacy.taskboardSchemaVersion` | 旧版本号保留在 legacy |
| `revision` | `revision` | 原样 |
| `tasks` | `tasks` | 每张按 §3 迁移为 Task v3 |
| `settings` | `settings` | 先保留 TB 命名空间（`settings.taskboard`）；M2 再合并统一设置 |
| `externalSync`（可选） | `externalSync` | 原样 |

### 5.3 辅助存储（不在任务账本中，M2 迁移时处理）

| 文件 | 去向 |
| --- | --- |
| SK `sessions-cache.json` | 统一观察缓存（`observationCache`），不当作任务 |
| TB `dsh-taskboard-templates.json` | 统一模板存储（INT-402） |
| TB `dsh-taskboard-assets/` | 统一附件存储（内容寻址，INT-402） |
| TB `dsh-taskboard-storage.json` | 旧数据目录引导文件；只读兼容，不复制为 v3 字段 |

## 6. 样例与测试

- `examples/task-v3.from-super-kanban.json`（状态 `done`（非人工验收）→ `in_review`）
- `examples/task-v3.from-dsh-taskboard.json`
- `tests/task-v3.test.mjs`：AJV schema 校验、序列化往返、状态迁移、`done` 断言、优先级映射、`ifVersion` 冲突语义。
