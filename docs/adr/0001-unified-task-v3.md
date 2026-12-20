# ADR-0001: 统一任务模型 v3 与状态语义

- 状态：Accepted（按设计说明书 v0.2 的推荐默认值，用户已确认“开展工作”）
- 日期：2026-12-20
- 关联任务：INT-002（依赖 INT-001）
- 规范：[task-v3.schema.json](../../schema/task-v3.schema.json) · 映射表：[task-v3-field-mapping.md](../design/task-v3-field-mapping.md)

## 背景

`dsh-kanban-master` 整合两个插件：Super Kanban（会话观察 + 多形态 UI）与 dsh-taskboard（任务账本 + agent 执行）。两者各有自己的任务模型，存在重叠且语义不一致：

- Super Kanban：4 个状态 `backlog | in_progress | blocked | done`，`archived` 是标志；`done` 可由规则/AI 推断；优先级 `P0–P3`；有 `subtasks`、`acceptanceCriteria`、证据/产出/研判字段；
- dsh-taskboard：7 个状态 `backlog | todo | in_progress | in_review | done | canceled | archived`，`blocked` 是标记；`done` 只有人能设置；`urgency` 三档；有 DoD `checklist`、`executions[]`、评论、执行配置；
- 两者的并发模型不同（Super Kanban 用 `expectedUpdatedAt`/ETag，dsh-taskboard 用 per-task `version` + ledger `revision`）。

必须固定一个“唯一任务”的语义，后续单账本、迁移、执行与 UI 才能共用。

## 决策

1. **状态机采用 dsh-taskboard 的 7 状态**：`backlog → todo → in_progress → in_review → done`，另有 `canceled`、`archived`；迁移表见 `TASK_TRANSITIONS`。
2. **`done` 只属于人**：`HUMAN_ONLY_STATUSES = ["done"]`；任何 agent 工具、调度器、AI/规则研判都不能写 `done`。Super Kanban 的 AI/规则 `done` 迁移为 `in_review`（待确认/待验收），并携带原 `completionBasis` 作为依据；只有 `completionBasis === "user"`（人工验收）才迁移为 `done`。
3. **`blocked` 是标记，不是状态**：`blocked: boolean` 与 `blockedBy: string[]`（依赖）独立。Super Kanban 的 `blocked` 状态迁移为 `in_progress + blocked:true`；原状态存 `legacyRefs[].status`。
4. **优先级统一为 `P0–P3`**：dsh-taskboard `urgency` 映射 `urgent→P0`、`normal→P1`、`relaxed→P3`，未知值→`P2` 并进入迁移报告；原 `urgency` 保存在 `legacy.urgency`/`legacyRefs[].urgency`。
5. **`subtasks` 与 `checklist` 并存、语义分开**：
   - `subtasks`（来自 Super Kanban）是工作拆分；有 `subtasks` 时 `progress` 由完成比例推导（既有 SK 规则）；
   - `checklist`（来自 dsh-taskboard）是 DoD/验收清单，**不**参与“工作量进度”。
6. **ID 保留 + 别名**：迁移保留原 ID，来源信息与原状态/优先级/version 写进 `legacyRefs[]`；新任务用 `t-…` 风格但不依赖前缀语义。迁移不按标题自动合并重复卡，只输出候选。
7. **并发**：任务级用 `version`（`ifVersion` 精确匹配，`versionMatches`），账本级用 `revision`；两者不能混用。HTTP 读取可保留 ETag/304；写入必须带版本，不匹配返回 409 语义。
8. **来源**：`origin` 枚举 `manual | session | agent | external | periodic | imported`；`createdBy/updatedBy` 以 actor 保存。旧 `origin`/`urgency` 等迁移信息进 `legacy`。
9. **模型规范**：以 `schema/task-v3.schema.json`（JSON Schema draft-07，`additionalProperties:false`）为机器的权威 schema；`src/shared/task-v3.ts` 是 TS 镜像与纯函数（状态机、映射、版本断言）。
10. **迁移不静默丢弃**：所有旧顶层字段必须有目标字段、`legacy` 入口或明确的后续迁移说明（见字段映射表）；未知字段进入 `legacy.unmapped` 并列入迁移报告。
11. **账本顶层**：Super Kanban 与 dsh-taskboard 的旧账本段落到 v3 账本的同名顶层（`tasks`、`projects`、`ideas`、`settings`、`usage`、`scan` 等），各自 settings 先以命名空间保留（`settings.superKanban`/`settings.taskboard`）；`schemaVersion=3` 取代旧版本号，旧版本号放 `legacy`。完整账本 schema 在 INT-201/202 细化。

## 考虑过的备选

- **保留 Super Kanban 的 4 状态**：更贴近现有 UI，但会破坏 dsh-taskboard 的 `in_review` / 人验收闸与 `done` 语义，且无法表达 `todo`、取消/归档为状态。**拒绝**。
- **把 `subtasks` 合并进 `checklist`**：单看像简化，但“工作量进度”和“验收完成度”会混在一起，并破坏 SK 的 progress 派生与 TB 的 DoD 验收。**拒绝**。
- **按标题自动合并重复卡**：会静默吞任务/审计数据。**拒绝**；只出候选、由人确认。
- **不保留 legacy 字段**：会丢历史状态/优先级/来源，无法回滚与解释。**拒绝**。

## 后果

- 后续实现（INT-201/202/203）必须遵守 `TASK_TRANSITIONS`、`agentMaySetStatus` 与 `versionMatches`；
- 迁移测试使用 `legacyRefs`/`legacy` 做逐字段对照；任何未映射字段应在报告中可见；
- `additionalProperties:false` 让新字段必须显式更新 schema 与类型；schema 或枚举扩展需要更新本 ADR 或新增 ADR；
- 本轮只确定**任务模型**；账本内部 settings 的最终合并、关系格式、执行记录细节分别由 INT-201、INT-202 的迁移实现补充。

## 附：默认值（来自设计 v0.2 的推荐项）

- `priority` 默认 `P2`（未知 urgency 同）；
- `version` 默认 `1`；`comments`/`executions` 默认 `[]`；
- 旧 SK 的 `createdBy`/`updatedBy` 缺省为 `{kind:"system"}`；
- `origin` 的 TB 推导：external → `external`；spawnedFrom → `periodic`；createdBy.kind=agent → `agent`；其余 `manual`。
