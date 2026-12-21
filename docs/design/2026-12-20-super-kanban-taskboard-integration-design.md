# dsh-kanban-master 整合设计说明书（Super Kanban × dsh-taskboard）

- 版本：草案 v0.2（待确认，v0.2 按 2026-12-20 反馈修订）
- 日期：2026-12-20
- 目标项目：[maxid/dsh-kanban-master](https://github.com/maxid/dsh-kanban-master)（已建仓，空仓库，默认分支 main）
- 许可证：MIT（已确认）；保留 dsh-taskboard 的 Apache-2.0 归属与 NOTICE
- 分析对象：
  - [maxid/dsh-super-kanban](https://github.com/maxid/dsh-super-kanban) @ `643d7c9`（0.12.8；0.12.7 + DSH 0.3.0-rc.4 适配，上游 PR #31 待合）
  - [maxid/dsh-taskboard](https://github.com/maxid/dsh-taskboard) @ `92acb31`（`dev`，0.10.6；fork 自 cloader/dsh-taskboard）
- 运行环境：DSH 0.3.0-rc.4（macOS 桌面版），`desktop` profile 当前同时安装了两个插件
- 状态：**本轮只交设计与需求分析，不改代码、不建执行任务。确认后才进入研发。**

**v0.2 修订（2026-12-20 反馈）**

- 项目名确定为 `dsh-kanban-master`（[仓库已建](https://github.com/maxid/dsh-kanban-master)，当前为空仓库，main 分支）；
- 许可证确定为 **MIT**（保留 dsh-taskboard Apache-2.0 的 LICENSE/NOTICE 与归属）；
- 新增 §4.10 执行编排与可靠性（Run/Attempt/Lease/Checkpoint、失败分类与重试退避、断点续跑与交接、重启/热重载对账、串行/并行执行组）；
- 新增 §4.11 VitePress + GitHub Pages 文档站设计（新内容架构、新视觉、中英双语、CI 部署）；
- 新增 FR-20–27、NFR-09–12 与任务 INT-311–315、DOC-01–05；D1 已确认，其余决策待确认。

---

## 0. 一页结论

**可以整合，且互补性大于冲突；但不建议把两套完整实现一次性合并。**

现状不是简单的“多一个插件”：两个插件都把自己的侧栏入口叫做「任务看板」，并且已经在同一批 DSH 会话上各自建卡。以下是 2026-12-20 14:25 左右的真实快照：

- 两个插件都启用在 `desktop` profile；
- Super Kanban 账本 10 张任务，dsh-taskboard 台账 47 张任务；
- Super Kanban 的 10 张任务中有 5 张，其 `primarySessionId` 正是 dsh-taskboard 的执行会话；
- 两张任务标题完全相同（因为 Super Kanban 会截断长标题，重复数只会被低估）；
- 两个插件注册的侧栏入口都叫「任务看板」（不同 id，但用户看到两个同名入口）。

**推荐路线：分阶段收敛为“一个任务中心、一个任务账本、一个任务生命周期”。**

| 阶段 | 目标 | 是否本轮 |
| --- | --- | --- |
| M0 | 确认目标与决策，建工程骨架与迁移夹具 | 否，确认后 |
| M1 | 共存止血：不再重复建卡、入口可区分、互链可追踪 | 否，确认后 |
| M2 | 统一任务模型 v3、单账本、迁移工具、统一 API/工具 | 否 |
| M3 | 执行内核与统一界面合流：认领/执行/调度/隔离/验收 + 观察/研判/多形态入口；可靠性/编排 INT-311–315 | 否 |
| M4 | 外部同步回归、兼容退场、全量回归与发布 | 否 |
| DOC | VitePress + GitHub Pages 文档站：新内容/新视觉/中英双语（可与 M2 起并行，M4 前上线） | 否，确认后 |

**推荐的长期形态**：

- 以 **dsh-taskboard 的任务账本与执行语义为骨架**：状态机、`ifVersion` 乐观并发、`done` 只属于人、项目边界认领、10 个 `taskboard_*` 工具、执行器/调度/隔离；
- 以 **Super Kanban 的观察与呈现层为上层**：会话扫描、AI/规则研判、证据/产出/进度、项目/时间线、多形态入口（全页/右侧/悬浮/会话页头/审批）与 i18n；
- 在已建仓库 **`maxid/dsh-kanban-master`** 中落地统一产品；旧的两个插件在迁移完成前保留兼容层与只读数据；不要长期维护“双账本 + 双写”。
- 许可证：**MIT**（已确认）。dsh-taskboard 为 Apache-2.0：凡取自/改写自它的文件必须保留 Apache-2.0 LICENSE、NOTICE 与署名，并在仓库的 `THIRD_PARTY_NOTICES.md` 说明；Super Kanban 的 MIT 版权与许可声明同样保留。
- 文档站：VitePress + GitHub Pages（内容与视觉重新设计，中英双语），详见 §4.11。
- 执行可靠性：Run/Attempt/Lease/Checkpoint + 分类重试退避 + 断点续跑/交接 + 重启对账 + 串行/并行执行组，详见 §4.10。

**需要你确认的决策见第 8 节**；每项都给了推荐默认值。若同意，直接回复“按推荐方案执行”即可。

---

## 1. 背景、目标与范围

### 1.1 背景

DSH 里同时存在两个“任务看板”：

- **Super Kanban**：从 DSH 会话中自动提取任务，AI 研判进度与证据，强调观察、整理、回顾与人工验收；
- **dsh-taskboard**：人建卡、agent 认领执行、人验收，强调可执行的闭环、调度、Git 隔离与结构化交付。

两者优点互补，但目前各自维护任务实体、状态与账本；同一条会话、同一项工作可能同时出现在两块看板里，且用户必须决定“去哪个看板看什么”。

### 1.2 本次交付

1. 本文《整合设计说明书》：现状分析、可整合性判断、方案比较、目标架构、需求清单（FR/NFR）、迁移策略、风险与待确认决策；
2. 配套的《整合任务规范清单》：带任务 ID、依赖、验收标准（DoD）、规模的 `M0–M4` 任务卡草案，作为确认后自动执行的输入。

### 1.3 本轮明确不做

- 不改任何代码、不建看板任务卡、不启动自动化执行；
- 不改变你当前已安装插件的配置或数据；
- 不创建 tag、不发布 npm、不做数据迁移。

---

## 2. 现状分析

### 2.1 两个项目事实卡

| 维度 | Super Kanban（maxid/dsh-super-kanban） | dsh-taskboard（maxid/dsh-taskboard） |
| --- | --- | --- |
| 定位 | 会话洞察 → 任务卡片 | 人建卡 → agent 认领执行 → 人验收 |
| 版本 / 提交 | 0.12.8 @ `643d7c9`（上游 0.12.7 + DSH 0.3.0-rc.4 适配；PR #31 待合） | 0.10.6 @ `92acb31`（`dev` 分支） |
| 许可证 | MIT | Apache-2.0 |
| 语言 / 构建 | 原生 ESM JS；零运行时依赖；自研 `scripts/build-client.mjs` 生成 `client.js`；`node --test` | TypeScript；`tsdown` 分别构建 host ESM 与 client CJS；`vitest` |
| 规模（快照） | 约 2.9 万行（`client/`、`server/` 源码，不含生成的 `client.js`）；76 个 JS/MJS 源文件 | 约 2.7 万行 TS/TSX；82 个源文件 |
| 测试（快照） | `npm test` 1,115 项通过；Chrome 通道 56 组浏览器工作流 | 57 个 spec/test 文件，约 728 个 `it/test` 用例（源码计数） |
| 账本 | `~/.dsh/storages/super-kanban/state.json`（version 2）+ `sessions-cache.json` | `~/.dsh/dsh-taskboard.json`（schemaVersion 1）+ 模板 + 图片附件 + 备份 |
| 状态 | `backlog / in_progress / blocked / done`；`archived` 为标志 | `backlog / todo / in_progress / in_review / done / canceled / archived`；`blocked` 是横向标记 |
| 优先级 | P0–P3 | `urgency`: urgent / normal / relaxed |
| 验收概念 | `acceptanceCriteria` 文本、`subtasks`、`completionBasis`、`lockedFields`、`review`/`attention` | DoD `checklist`（逐项 checked + evidence note）、结构化 `executionReport`、`comments`、人验收 `done` |
| 执行能力 | 无执行器；不向 agent 派工作 | 手动/定时/cron；模型+推理强度、preset、permission；并发队列、会话复用、worktree/多仓库镜像隔离、diff、合并、清理 |
| Agent 工具 | 无任务协议工具 | 10 个 `taskboard_*`；代码级协议闸（agent 不能 done、任务被持有不可抢、跨项目不可认领） |
| API / 鉴权 | `/super-kanban/api`；显式 owner-only（`auth:"required"` + 校验 owner `PeerScope`，旧宿主回退 `connection.admit`） | `/dsh-taskboard` + SSE；`webServer.register` 时未显式声明 `auth`，安全边界依赖宿主默认行为 |
| 客户端入口 | 侧栏 `sidebar.panellist` id `super-kanban`，label「任务看板」，order 2；`main` slot key `super-kanban`；另有右侧栏 tab、会话页头按钮、全屏悬浮层/悬浮入口 | 侧栏 `sidebar.panellist` id `dsh-taskboard`，label「任务看板」，order 10；`main` slot key `dsh-taskboard` |
| 平台要求 | node ≥ 22.19；DSH 范围已含 0.3.0-rc.4 | node ≥ 24.9；`engines.dsh` ≥ 0.2.2-rc.3，在 0.3.0-rc.4 上已运行 |

### 2.2 Super Kanban 的强项

**观察与研判（它的核心价值）**
- 自动扫描 DSH 会话（v4 压缩/明文日志、SQLite 第 3 版未冷归档部分）、工作区注册表、投影缓存等，增量比对后自动建卡；
- 规则引擎 + 可选 DSH 原生 LLM 研判：任务目标、进度、证据（带会话/序号引用）、关键事实、问题、下一步、交付物、关键词与原生日志目标；
- `review`/`attention`/`lockedFields`/`completionBasis` 等人工保护语义，避免模型覆盖用户判断；
- AI 预算、模型目录路由、冷却重试、凭据遮盖，只经 DSH 的 LLM 服务调用；
- 支持本机其他工具（Codex、OpenCode、Claude Code 等）来源会话的只读索引。

**呈现与工作流体验**
- 多种形态：全局看板、右侧栏、悬浮看板/悬浮入口、会话页头按钮；
- 多种视图：看板、待处理、项目、列表、层级、时间线、日程、产出、维护；
- 项目、tags、到期日、置顶、任务关系、子任务、验收条件、活动/历史；
- 灵感便签、快聊、续做草稿、看板内审批（工具/方案/CUA 授权）、待审批提醒；
- 搜索、分页、拖拽、键盘操作、窄屏适配、中英双语。

**工程与质量**
- 零第三方运行时依赖；浏览器 bundle 可重现；
- 1,115 项 Node 测试 + 56 组 Chrome 工作流；大量架构/契约/安装文档；数据备份/恢复、原子写、损坏保护。

**它的短板**
- 任务只到 `backlog / in_progress / blocked / done`，没有 `todo`、`in_review`、取消/归档状态，也没有正式的执行/验收闭环；
- 没有 agent 认领、可执行任务、调度、模型/preset 执行、隔离、diff/merge；
- “已完成”可能由规则/AI 推断，不是用户验收后的唯一结论。

### 2.3 dsh-taskboard 的强项

**可执行的任务协作闭环**
- 10 个 `taskboard_*` agent 工具：查板/读卡/建卡/改卡/移卡/评论/软删除/验收清单/执行报告等；
- 代码级协议闸：agent 永远不能把任务移到 `done`（只能人做）、被持有不可抢占、跨项目不可认领；`ifVersion` 乐观锁；
- 结构与审计：执行记录、评论流、结构化执行报告（摘要/改动文件/自验/产物/风险）、DoD 清单（附证据 note）、版本与修改者；
- 状态机：`backlog → todo → in_progress → in_review → done` 及取消/归档；`blocked` 标记、`waitingForHuman` 人工等待、`blockedBy` 依赖门禁。

**执行内核**
- host 侧手动执行/一次性定时/cron 周期执行，浏览器关掉也运行；并发上限与队列、错过的窗口处理；
- 任务级模型 + 推理强度、preset、permission（三档）、执行隔离；
- 每次执行独立 worktree + 任务分支（单仓库/多仓库镜像），验收时一键合并、diff 查看、清理；支持续跑；
- 周期任务完成后“新建待办/移回待办”策略；定时任务可新建或复用既有会话。

**管理与分发**
- 模板、图片附件、JSON 导入导出/预览、CSV、健康诊断、数据目录迁移；
- 外部任务同步（Jira、禅道、TAPD）、外部会话自动纳入（默认关）；
- 中/英/俄界面、设置面板、看板内 diff、归档会话时同步归档任务。

**工程与质量**
- TypeScript 双构建、57 个 spec/test 文件约 728 个用例、295 次提交历史、发布/构建脚本较完整。

**它的短板**
- 没有 Super Kanban 的“从会话自动提取任务 + 深度研判”能力；自动纳入会话也远不如 Super Kanban 的证据/进度/产出分析；
- 没有项目总览、时间线、产出、悬浮/侧栏、待审批聚合、快聊/便签等丰富呈现；
- 看板入口、UX 与 Super Kanban 有重叠但不统一。

### 2.4 重叠与冲突

| 维度 | 现状 | 直接后果 |
| --- | --- | --- |
| 入口 | 两个插件侧栏 label 都是「任务看板」 | 用户看到两个同名入口 |
| 任务来源 | Super Kanban 自动扫描所有 DSH 会话；dsh-taskboard 的执行会话也是 DSH 会话 | 同一会话被两块板各自建卡（见 2.5） |
| `done` 语义 | Super Kanban 的 `done` 可由规则/AI 推断；dsh-taskboard 的 `done` 只能是人的验收动作 | 合并时若混淆会出现“AI 说完成但没人验收” |
| `blocked` | Super Kanban 是状态；dsh-taskboard 是任意非终态上的标记 | 状态机无法直接映射 |
| 状态/列 | 4 列 vs 5 列 + 取消/归档 | 需要统一状态枚举与迁移表 |
| 优先级 | P0–P3 vs 3 档 urgency | 排序/筛选/显示标准不一 |
| 清单 | Super Kanban 有 `subtasks` + `acceptanceCriteria`；dsh-taskboard 有 DoD `checklist` + report | “子任务/验收清单/验收条件”概念重叠 |
| 并发写 | Super Kanban 用 `expectedUpdatedAt` / ETag；dsh-taskboard 用 per-task `version` + ledger `revision` | 写路径不能简单拼接 |
| 存储与备份 | 两套文件、两套导入/导出、两套附件/模板 | 用户要备份两次，数据互不引用 |
| 安全 | Super Kanban 显式 owner-only 入站校验；dsh-taskboard 注册 prefix 时未显式声明 auth | 统一后必须统一为显式 owner-only |
| 技术栈/许可证 | JS/ESM + node:test + 零依赖 vs TS + tsdown + vitest；MIT vs Apache-2.0 | 合并需要工程迁移与许可合规处理 |

### 2.5 现场证据（2026-12-20 14:25 左右快照）

- `desktop` profile 同时启用两个插件；
- Super Kanban 账本：10 张任务（7 `in_progress`、3 `done`），`autoScan: true`；
- dsh-taskboard 台账：47 张任务（36 `todo`、5 `backlog`、3 `in_review`、2 `in_progress`、1 `archived`），`syncExternalSessions: false`；
- 两边引用的会话 id 交集为 5 个；Super Kanban 10 张任务中有 5 张的 `primarySessionId` 落在 dsh-taskboard 的执行会话集合中；
- 归一化标题后有 2 张完全同名（Super Kanban 会截断长标题，因此这是重复数的下界）。

> 说明：这些数字来自当前本机账本的只读统计，仅用于说明“重复已经在发生”。数据会随着使用继续变化。

### 2.6 现状判断

- **互补性 > 冲突**：Super Kanban 强在“知道发生了什么、如何呈现与回顾”，dsh-taskboard 强在“让工作被执行、交付与验收”。重叠集中在“任务”这个容器与入口，而非各自的核心能力。
- 直接“两个完整产品拼在一起”会很昂贵：合计约 5.6 万行、两套数据模型、两套状态机、两套界面与构建体系。
- 因此需要先统一定义“一个任务”和“一个真源”，再做能力合流；**M1 先止血，避免用户在等待期间继续产生重复数据。**

---

## 3. 方案比较与选型

### 3.1 候选方案

| 方案 | 做法 | 收益 | 成本 / 风险 | 结论 |
| --- | --- | --- | --- | --- |
| A 单点移植 | 选一个项目，把另一个的关键能力搬进来（如给 Super Kanban 加执行器，或给 dsh-taskboard 加会话洞察） | 最终单源、UX 一致 | 一次性改动大；重写核心不变量风险高 | 作为终态方向，但不是第一步 |
| B 轻量共存桥接 | 保留两套账本与 UI，只做去重、互链、跳转、按需转化 | 最快见效、风险低 | 双账本长期存在、状态对不上、维护负担 | 只作为 M1 过渡，不作为终态 |
| C 统一产品 | 统一任务模型、单账本、单入口；观察与执行作用于同一个任务 | 目标态：体验、数据一致、维护最好 | 成本最高；需要迁移与分阶段发布 | **推荐为终态，分阶段落地** |
| D 只做约定/手工分工 | 不开发，用户分别使用两块看板 | 零开发 | 重复入口与重复任务持续存在 | 不推荐 |

### 3.2 推荐选择

1. **终态选 C**：单一任务中心；
2. **M1 先用 B 的轻量手段止血**（不改主模型），然后 M2–M4 向 C 收敛；
3. **基座建议**：任务账本/状态机/执行内核采用 dsh-taskboard 的语义与实现，观察与 UI 采用 Super Kanban 的资产；
4. **产品归属（已确认）**：统一产品落在 [maxid/dsh-kanban-master](https://github.com/maxid/dsh-kanban-master)（已建仓）；旧插件在迁移与回滚窗口内保留；
5. **许可证（已确认）**：项目采用 **MIT**；因包含/改写 dsh-taskboard 的 Apache-2.0 代码，必须保留其 Apache-2.0 LICENSE/NOTICE 与署名，新增 `THIRD_PARTY_NOTICES.md`，并在被修改的文件处标注改动；Super Kanban 的 MIT 版权声明同样保留。

> 为什么不是反过来（以 Super Kanban 的账本做底）？Super Kanban 的状态机、并发与执行安全约束较弱，而 dsh-taskboard 的 `ifVersion`、`done` 只属人、认领边界、执行器与调度是更难重建、也最容易出错的部分；把它们的语义保留下来更划算。Super Kanban 的观察/UI 是增量能力强项，适合在统一核心上逐步重建/移植。

### 3.3 设计原则

1. **单一真源**：一个任务账本；任何观察、执行、外部同步都是对同一任务的补充，不做两套账本的双写。
2. **验权只属于人**：`done` 只能由人设置；AI 的“完成”建议只能进入“待验收/待确认”，并保留依据。
3. **会话是证据，不是任务**：一个任务可关联多条来源会话（观察）与多次执行会话（执行）；引用可追溯，不把“会话”硬当成卡片。
4. **观察与执行解耦，但作用于同一任务**：扫描/研判不直接改变执行状态；执行状态也不覆盖用户的锁定字段。
5. **一个入口、渐进披露**：单一「任务看板」入口；从看板 → 详情抽屉 → 执行/报告/证据，按需展开。
6. **兼容与可回退**：保留旧工具名与旧数据的迁移路径；迁移前备份、可回滚；旧插件在过渡期不强制卸载。

---

## 4. 目标设计与需求

### 4.1 目标架构

```mermaid
flowchart TB
  subgraph HOST["DSH 0.3.0-rc.4 Host（不改宿主源码）"]
    subgraph TC["统一任务插件 dsh-kanban-master"]
      API["HTTP API / SSE / Cordis 服务 / taskboard_* 工具"]
      CORE["Task Core：状态机、校验、权限、乐观并发"]
      LEDGER[("统一任务账本 v3")]
      OBS["Observation Engine：会话扫描、规则/AI 研判、预算"]
      EXEC["Execution Engine：claim、run、cron、队列"]
      GIT["Git 隔离：worktree、diff、merge"]
      EXT["外部同步适配器（M4）"]
      API --> CORE
      CORE --> LEDGER
      OBS --> CORE
      EXEC --> CORE
      EXEC --> GIT
      EXT --> CORE
    end
    SRC["DSH 会话日志 / 工作区注册表 / LLM 服务 / Workspace 服务"] --> OBS
  end
  UI["统一任务中心 UI\n全页 · 右侧栏 · 悬浮 · 会话页头"] --> API
  AG["Agent 会话（taskboard_* 工具）"] --> API
  EXT -->|"Jira / 禅道 / TAPD（后续）"| NET(("外部服务"))
```

### 4.2 统一任务模型（schema v3）要点

以 dsh-taskboard 的 `TaskRecord` 为底，叠加 Super Kanban 的观察/研判字段（全部为可选字段，旧任务可缺省）。主要字段分组：

| 分组 | 字段（示例） | 来源/说明 |
| --- | --- | --- |
| 身份与归属 | `id`、`workspaceId`、`title`、`description`、`prompt`、`tags` | TB；`description/prompt` 让任务可执行 |
| 生命周期 | `status`、`blocked`、`waitingForHuman`、`waitingReason`、`blockedBy` | TB；`blocked` 不再占状态列 |
| 优先级/分类 | `priority: P0–P3`、`origin`、`source`、`createdBy/updatedBy` | SK 的 P0–P3；TB 的 urgency 迁移映射 |
| 观察与研判 | `goal`、`ai`、`evidence`、`keyFacts`、`issues`、`nextSteps`、`artifacts`、`subtasks`、`progress`、`completionBasis`、`attention`、`review`、`sessionContext`、`sessions[]` | SK；`subtasks` 用于工作量分解，与 DoD 清单分开 |
| 验收 | `acceptanceCriteria`、`checklist[]`（DoD，逐项 checked/note/evidence） | SK 填文本条件，TB 的可勾清单 |
| 执行 | `execution`（mode/cron/runAt/会话复用策略…）、`model`、`presetId`、`permission`、`isolation`、`claimedBy/claimedAt`、`executions[]`、`branch/branches` | TB；执行器、调度、隔离与审计 |
| 协作/历史 | `comments[]`、`history[]`、`executions[].report` | TB 评论 + SK 历史；UI 合并时间线展示 |
| 并发/审计 | `version`、`createdAt/updatedAt`、`legacy`（原系统 id 别名） | TB 的 per-task version + ledger revision |

**关键语义决定（推荐默认）**

1. **状态集合**：`backlog`（待规划）、`todo`（待办/可认领）、`in_progress`、`in_review`（待验收/待确认）、`done`、`canceled`、`archived`；`blocked` 是标记，任意非终态可带。
2. **`done` 只属于人**：agent 工具、AI 研判、调度器都不能把任务设为 `done`；人验收后才可以。Super Kanban 原来由规则/AI 判定的 `done`，迁移时进入 `in_review`，同时保留原来的 `completionBasis`/`attention` 供人确认。
3. **Super Kanban 的状态迁移**：`backlog → backlog`；`in_progress → in_progress`；`blocked → in_progress + blocked:true`；`done + completionBasis:"user" → done`；`done`（非人工验收）`→ in_review`；`archived → archived`；原状态保存在 `legacy`。
4. **优先级**：统一为 P0–P3（SK 已有）；旧 urgency 映射：`urgent→P0`、`normal→P1`、`relaxed→P3`（`P2` 保留给后续细化；映射表在迁移工具中集中实现、带单测）。
5. **进度**：有 `subtasks` 时按完成比例算（沿用 SK）；否则沿用研判的 `progress`；DoD `checklist` 不参与“工作量进度”，只参与验收完成度。
6. **并发**：任务用 `version`（`ifVersion`），账本用 `revision`；HTTP 读取可保留 `ETag`/304；拒绝无版本写入与静默覆盖。
7. **ID**：保留原 ID（`t-…` 与 `t_…` 均可作为历史 ID）；新增 `legacy` 别名映射；新任务统一新格式（实现时在 ADR 确认）。交互在内部按“不透明字符串”处理。
8. **重复卡**：迁移默认**不按标题自动合并**，只产出一份“疑似重复候选”报告，由用户确认合并（或保留）；明确的会话归属用于推荐合并候选。

`TaskRecord` 的完整 schema、JSON Schema/类型定义与样例在 M0 的 `INT-002` 产出，经确认后再进入 M2 的实现。

### 4.3 状态机（推荐）

```
              ┌──────────── canceled ◄─── (非终态)
              ▼
backlog ──► todo ──► in_progress ──► in_review ──► done ──► archived
   ▲          ▲            │              │           │
   └──────────┴────────────┴──────────────┘           └──► todo（人在 done 后可重开）
                 in_review 的退回：→ in_progress / todo      canceled/archived → todo
```

- `in_review` 的含义统一为“**等待人确认**”：可以来自 agent 执行完成，也可以来自 Super Kanban 的研判结论；来源不同显示不同的徽标与依据。
- `blocked` 只影响门禁与展示（红色标记），不占列；`waitingForHuman` 进入“待我处理”筛选。
- 状态迁移规则沿用 dsh-taskboard 现有 `canTransition`，把“agent 不能 done”等协议闸保留在工具层与存储层两处。

### 4.4 模块职责（目标）

| 模块 | 责任 | 主要来源 |
| --- | --- | --- |
| Task Core | 任务校验、状态迁移、验收/锁定、并发、评论/历史、事件 | dsh-taskboard 的 `store` / `protocol` / `tools` 语义 |
| Ledger | 单文件原子账本、revision、锁、备份/恢复、迁移 | dsh-taskboard `storage`/`store`，补 Super Kanban 的备份/损坏保护 |
| Observation Engine | 会话发现/解析、增量缓存、规则与 LLM 研判、AI 预算/模型路由、证据/产出提取 | Super Kanban `server/sessions*`、`analyzer-*` 等 |
| Execution Engine | 认领、执行会话、模型/preset/permission、并发队列、停止/续跑、执行审计 | dsh-taskboard `execution` / `scheduler` |
| Git 隔离 | worktree / 多仓镜像、分支、diff、merge、清理 | dsh-taskboard `git` / `isolation` |
| API / Tools | owner-only HTTP + SSE + Cordis 服务；`taskboard_*` 工具；兼容层 | 二者合并，鉴权以 Super Kanban 的 owner 准入为基线 |
| UI | 看板/待处理/项目/列表/时间线/产出/日程/维护；全页/右侧/悬浮/会话页头；审批 | Super Kanban 的 UI 母本 + dsh-taskboard 的执行详情 |
| Adapters | 外部会话/任务同步、模板、附件、i18n | dsh-taskboard（M4 回归/纳入） |

### 4.5 接口、工具与事件（设计约束）

- **HTTP**：统一新前缀（暂定 `/kanban-master/api`），同时保留 `/dsh-taskboard` 与 `/super-kanban/api` 的临时兼容路由/只读适配；旧客户端在过渡期不中断。
- **鉴权**：所有 HTTP/SSE 路由必须显式 owner-only（`auth:"required"` + 校验 owner `PeerScope`；旧宿主回退 `connection.admit`），非 owner 401/403，不得回退到无鉴权。
- **SSE**：事件带 `revision`（last-event-id/断线重连语义），覆盖任务变更、执行状态、扫描进度；事件体不携带凭据。
- **Cordis 服务**：暴露稳定的 `ctx.get("taskCenter")`（暂名）读取快照、订阅、调用命令，供其他插件集成，不再要求跨插件 HTTP 调用。
- **Agent 工具**：保留 `taskboard_*` 的 10 个工具名与主要参数/错误码，继续沿用“先读后动、先认领后干活、不能 done、用户确认才验收”的协议；新的 `taskboard_create` 应能接受统一模型字段。
- **并发**：所有变更命令带 `ifVersion`（任务）或 `revision`（账本级，如设置/导入）；冲突返回 409，不重放写入。
- **旧数据**：迁移前原文件保留只读备份；导入导出格式带 schemaVersion；格式未知时拒绝覆盖。

### 4.6 统一界面（需求要点）

- **单一入口**：只注册一个「任务看板」侧栏入口和一个 `main` panel id；旧两个 id 提供路由/跳转兼容。
- **视图**：
  - 看板：`backlog / todo / in_progress / in_review / done` 五列 + 取消/归档/回收站入口；`blocked` 标记；筛选/搜索/分页/分组/拖拽；
  - 待处理：合并 SK 的 `attention`（待你确认/待确认进度/待验收/执行中断）与 TB 的 `waitingForHuman`、待审批；
  - 项目、列表、层级、时间线、日程、产出、维护（沿用 Super Kanban 的信息架构）。
- **详情抽屉**（建议自上而下）：标题/状态/优先级/锁定 → 目标与来源会话 → 验收入口（条件 + DoD 清单 + 报告）→ 执行区（执行方式、模型/preset/permission、控制、执行记录、diff/合并）→ 证据/问题/下一步/产出 → 子任务 → 评论与历史 → 关系/属性。
- **执行动作**：立即执行/续跑/停止/重试；领取/释放；验收通过（`done`）或退回并填原因；一键合并/清理 worktree；仅人对 `done` 生效。
- **多形态**：全页主面板、右侧栏 tab、悬浮看板/入口、会话页头入口；会话页内的审批/待处理卡片继续保留（来自 SK）。
- **其他**：中英（可含俄语）i18n、响应式、键盘/焦点、`prefers-reduced-motion`、空态/错误态、加载/重试。

### 4.7 功能需求（FR）

| 编号 | 需求 | 来源 | 优先级 | 验收要点（摘要） |
| --- | --- | --- | --- | --- |
| FR-01 | 单一入口：一个「任务看板」侧栏入口 + 一个 main panel；同名入口消失 | 两者 | P0 | 侧栏只出现一个；两个旧 id 的旧链接转为兼容跳转 |
| FR-02 | 统一状态机与 `done` 仅人；`blocked` 标记；`ifVersion` 并发 | TB | P0 | 状态机/工具闸测试；agent/调度器不能 done；冲突 409 |
| FR-03 | 会话观察与研判：自动扫描、增量、规则/AI、证据/目标/产出/进度、待查看提醒 | SK | P0 | 移植现有 SK 用例；同一会话不重复建卡；预算/模型路由不回退 |
| FR-04 | 会话洞察任务可执行化：把观察任务转为/关联为可执行任务，保留证据与来源 | SK+TB | P0 | 一键生成/关联，审计与回链完整；不产生第二张重复卡 |
| FR-05 | 人/agent 建卡：描述、prompt、项目、优先级、清单、模板；便签转任务 | 两者 | P1 | 表单、校验、模板、乐观锁与现有 TB 测试 |
| FR-06 | `taskboard_*` 工具与认领协议：10 工具、项目边界、先读后动/先认领后干活、评论、清单证据、执行报告 | TB | P0 | 旧工具名/参数/错误码兼容；越权/跨项目被拒；执行协议提示仍存在 |
| FR-07 | 执行：run/stop/retry/续跑，模型+推理强度、preset、permission、并发队列、会话复用 | TB | P0 | 现有 execution 用例；状态/审计；并发上限 |
| FR-08 | 定时：一次性/cron、周期完成策略、错窗行为 | TB | P1 | 现有 scheduler 用例；host 关浏览器仍运行；nextRunAt 一致 |
| FR-09 | 隔离与合并：worktree/多仓库镜像、分支、diff、merge、清理 | TB | P1 | 现有 git 集成测试；降级路径；合并不吞冲突 |
| FR-10 | 验收与交付：DoD 清单 + 证据、结构化报告、评论、历史、通过/退回原因 | SK+TB | P0 | 验收测试；未勾清单提醒；退回原因被下轮读到 |
| FR-11 | 依赖与门禁：同项目 `blockedBy`、认领/手动/定时/验收续跑门禁、`waitingForHuman` | TB | P1 | 依赖环/自引用/跨项目拒绝；门禁开关；跳过原因可见 |
| FR-12 | 项目与视图：项目、看板、待处理、列表、时间线、产出、日程、维护 | SK | P1 | 现有 SK 功能回归/浏览器工作流 |
| FR-13 | 多形态入口：全页 + 右侧栏 + 悬浮 + 会话页头 + 看板内审批/待处理 | SK | P1 | 视觉/键盘/窄屏；不阻塞主流程 |
| FR-14 | AI 辅助：模型路由、预算、快聊、续做草稿、润色 | SK | P2 | 模型清单/预算/脱敏用例；失败可降级 |
| FR-15 | 外部同步：Jira/禅道/TAPD、外部会话自动纳入 | TB | P2 | M4 回归；不阻断核心闭环 |
| FR-16 | 数据：迁移（双账本）、备份恢复、JSON/CSV 导入导出、模板、附件、回收站 | 两者 | P0/P1 | 迁移 dry-run/回滚/幂等；备份恢复往返；无数据丢失 |
| FR-17 | i18n、a11y、响应式：中英（可含俄语）、键盘焦点、窄屏 | 两者 | P1 | 现有 i18n/响应式测试；新增词条同步 |
| FR-18 | 安全：owner-only HTTP/SSE、本地数据、AI 发送范围与凭据遮盖 | SK | P0 | 非 owner 401/403；无 token 泄漏；AI 仅发送允许范围 |
| FR-19 | 兼容与可回退：DSH 0.3.0-rc.4；旧工具/路由兼容层；旧账本只读备份与回滚 | 两者 | P0 | 兼容测试；升级指南；旧数据可回滚 |
| FR-20 | Run/Attempt/Lease/Checkpoint 持久化与 RunSupervisor：每次派发可追踪、可恢复、不丢 | v0.2 新 | P0 | 重启/热重载/断网模拟后 Run 状态正确；不会永久卡在 running/in_progress |
| FR-21 | 失败分类与自动重试：瞬态错误有限重试 + 退避 + 上限；配置/权限错误快速转人工 | v0.2 新 | P0 | 429/超时/断连夹具；重试次数/退避/审计；达上限 waitingForHuman；不无限重试 |
| FR-22 | 断点续跑：同会话恢复优先、新会话交接包；上下文满/轮次上限自动继续，预算耗尽转人工 | v0.2 新 | P0 | 中断后续跑不重做已完成；DoD/报告/分支一致；轮次计数与上限可见 |
| FR-23 | 宿主重启/热重载/看门狗与租约：adopt 存活 agent、失联 Run 恢复、防双跑、与 session-auto-resume 仲裁 | v0.2 新 | P0 | 两种重启演练；租约回收；重复继续被拒；用户取消不自动恢复 |
| FR-24 | 串行/并行执行组：有序串行、并行并发上限、失败策略、暂停/取消、与 blockedBy 联动 | v0.2 新 | P0 | 组策略测试；并发 ≤ 上限；失败 halt/continue；进度与阻塞原因可见 |
| FR-25 | 运行可观测与人工接管：Attempt 时间线、错误分类、nextRetryAt、重试/继续/重置预算/释放租约动作 | v0.2 新 | P1 | 详情显示与动作测试；系统评论审计；无敏感信息 |
| FR-26 | VitePress 文档站：新内容/新视觉、中英双语、GitHub Pages 部署、搜索/SEO/质量门 | v0.2 新 | P1 | docs:build 通过；Pages 实际可访问；新内容评审通过；不照搬旧站 |
| FR-27 | 许可与归属：MIT 主许可 + dsh-taskboard Apache-2.0 第三方声明可审计 | v0.2 新 | P0 | LICENSE/NOTICE/第三方清单检查；发布包包含声明 |

### 4.8 非功能需求（NFR）

| 编号 | 需求 | 验收要点（摘要） |
| --- | --- | --- |
| NFR-01 | 数据完整性：单写入者、原子写、锁、`ifVersion`/revision、不丢更新 | 并发冲突测试；崩溃恢复；损坏文件保护 |
| NFR-02 | 迁移安全：双账本 dry-run、幂等、备份、可回滚、未知版本拒写 | 迁移演练：迁移前后计数/字段核对；二次运行无变化；回滚成功 |
| NFR-03 | 性能：大看板（≥1,000 任务）与大会话扫描可用；分页/索引/增量 | 基准记录；首屏/筛选/保存耗时不回退 |
| NFR-04 | 兼容性：不修改 DSH 源码；DSH 0.3.0-rc.4 下加载/操作正常；engines 声明准确 | 在真实隔离 DSH 中加载/扫描/执行/验收；清单测试 |
| NFR-05 | 可测试性与质量门：保留并扩展现有 Node/浏览器/真实宿主测试 | 全量测试/CI 通过；关键路径覆盖；回归夹具 |
| NFR-06 | 安全与隐私：显式 owner-only；本地数据；LLM 发送按已有规则 | 安全测试；非 owner 拒绝；敏感信息扫描 |
| NFR-07 | 许可合规：项目主许可 MIT；dsh-taskboard 的 Apache-2.0 归属与 NOTICE；Super Kanban MIT 归属保留 | LICENSE/NOTICE/第三方声明审阅通过 |
| NFR-08 | 可维护性：统一类型、单一模型定义、清晰模块边界与 ADR | 类型检查/构建；代码评审；无重复状态实现 |
| NFR-09 | 无人值守可靠性：网络/限流/超时/宿主重启/轮次上限等故障注入下，任务不丢失、不无限自旋，恢复后继续 | 故障注入用例全过；重试/续跑审计完整；不超出预算与上限 |
| NFR-10 | 防重入/幂等：同一 Run 不会并发重放；合并/验收/删除等副作用不自动重试 | 租约/版本冲突测试；重复派发被拒；副作用审计 |
| NFR-11 | 文档站质量：VitePress 构建可复现、base path 正确、链接/双语/SEO/可访问性/移动端达标 | docs:build 通过；Pages 实际访问；Lighthouse/审查记录 |
| NFR-12 | 许可合规可审计：MIT 主许可与 Apache-2.0 第三方声明齐全、来源可追溯 | 第三方声明与文件头检查通过；发布前审阅 |

### 4.9 数据迁移与兼容（设计）

1. 迁移源：Super Kanban `state.json`（v2）与 dsh-taskboard `dsh-taskboard.json`（schemaVersion 1）；模板/附件/设置分别迁移。
2. 迁移必须 **dry-run 预览 → 用户确认 → 备份 → 写入 → 报告**；默认保留原文件，支持回滚。
3. 迁移映射：状态/优先级/字段均集中在一张映射表；冲突（ID 冲突、未知枚举、缺失 workspace、孤儿执行记录）进入问题清单，不静默丢弃。
4. 不自动按标题合并重复卡；列出"疑似重复"（同会话 / 标题相似）让用户选择。合并与撤销沿用已有的冲突保护思路。
5. 旧插件下线后，旧数据只读保留至少一个版本周期；回滚文档与脚本随版本发布。


### 4.10 执行编排与可靠性（v0.2 新增）

> 目标：被派发的工作不因网络抖动、限流、上下文/轮次上限、DSH 重启、宿主热重载或 agent 掉线而沉默失败或丢失；用户随时能看到现在在哪、为什么停、下一步是什么，并能自动或一键继续。

#### 4.10.1 对象

| 对象 | 说明 |
| --- | --- |
| **Run（本次执行）** | 一次“把任务交给 agent”的调度。沿用 `ExecutionRecord`，扩展 `outcome: queued/running/succeeded/failed/canceled/interrupted`、`attempt`、`continuationRound`、`lastErrorCode/lastErrorMessage`、`nextRetryAt`、`lease`、`checkpoint`。 |
| **Attempt（尝试）** | Run 内的一次连续执行。同一会话继续或新会话交接都会生成可审计的 Attempt；Attempt 失败/中断不改变任务本身的“验收”结论。 |
| **Lease（租约）** | `{ runId, ownerInstanceId, ownerSessionId, heartbeatAt, expiresAt }`。同一任务同时只允许一个有效租约；租约过期且无存活 agent 时才可回收，回收/重排必须写审计，防止双跑。 |
| **Checkpoint** | 从 DSH 会话日志派生的持久进度：最后 `seq`/turn、`turn/end` 原因、DoD 勾选、最后一次执行报告、分支/提交/diff 摘要、下一步。不复制完整日志。 |
| **ExecutionGroup（执行组）** | 任务集合 + 编排策略（`serial`/`parallel`、门禁、并发、失败处理、暂停），见 4.10.5。 |
| **RunSupervisor** | 宿主内常驻的监督层（不替代 DSH agent loop）：负责派发、租约/心跳、看门狗、分类重试、断点续跑、启动对账、通知与审计。 |

#### 4.10.2 失败分类与自动处理

| 类别 | 典型例子 | 默认处理 |
| --- | --- | --- |
| 瞬态 / 可重试 | 模型请求超时、连接重置、429/5xx、流中断、空响应、偶发工具调用超时 | 先交给 DSH 原生 `dsh-llm-retry` 在同一步内重试（当前 normal 模式约 5 次、500ms→10s 退避）；turn 级失败由 RunSupervisor 按退避重启同一 Run（重试前核对会话/工作区/DoD，不盲目重做） |
| 上下文 / 轮次上限 | 上下文溢出、`max-tokens` 结束、压缩后仍不够、DSH goal 轮次上限（`maxGoalRounds`）用尽、单 turn 步数达到限制 | 触发“继续轮”：同会话继续（优先）或新会话 + 交接包；计入 `continuationRound`，直到 `maxAutoContinuations`；达到上限 → `waitingForHuman` 并展示原因、最后进展与建议 |
| 宿主/基础设施 | DSH Host 重启或崩溃、热重载、worker 丢失、存储写失败 | 启动/重载时对账：仍有存活 agent 的 Run 采用（adopt）并继续观察；失联 Run 标为 `interrupted`，预算内自动续跑或重排；存储写失败有界重试并保留内存操作；不把运行中记录永久留在 in_progress |
| 配置 / 权限 | 模型/provider 不可用或无权限、preset 损坏、workspace 丢失、认证失败 | 不做无意义重试。置为 `waitingForHuman` 或 `blocked`，写明“需要修什么”；可配置显式 fallback 模型（仅当用户预先设置） |
| 用户动作 | 停止/取消/暂停/归档任务 | 立即停止，不自动重试；记录操作者、原因并清理租约 |
| 无进展 / 语义失败 | turn 正常结束但任务仍未到 `in_review`、DoD 连续无变化、重复同类报错 | 先按继续轮处理；连续无进展阈值到达 → `waitingForHuman`，附最后进展、错误、下一步建议；不无限自旋 |

**分层重试、不能互相放大**：DSH provider 级重试（`llm-retry`）优先；RunSupervisor 只在 turn 已终止且被判定可恢复时才重试；每次重试必须写 Attempt 记录并设置 `nextRetryAt`。默认建议（全部可配置）：Run 级瞬态重试 ≤3 次，退避 30s → 2m → 10m（带抖动）；单 Run 自动续跑轮次 ≤5；同一错误连续发生到阈值后直接升级人工。到达任一上限进入 `waitingForHuman`，**不无限自旋，也不静默丢失**。用户可在详情里“立即继续”/“继续并重置预算”。

#### 4.10.3 断点续跑与上下文交接

1. **同一会话优先**：会话仍存在且可恢复时，用 `ctx.agents.resume(sessionId)` 恢复并发送一条可见的续跑消息；消息带 `runId`/Attempt 编号，说明上次终止原因、当前 DoD/未完成项，并要求先核对工作区与已完成的改动、不要重做。
2. **新会话 fallback**：会话损坏/不可恢复、上下文已满或用户选择“新会话重开”时，创建新执行会话并注入**交接包**：任务标题/描述/prompt、验收条件与 DoD 当前状态、最近评论、最后一次执行报告、最后错误、分支/提交/diff 摘要、下一步。交接包由持久字段**确定性生成**，不依赖模型记忆；可在消息中附上一段压缩摘要。
3. **上下文满**：先由 DSH compaction 恢复；仍失败或 `max-tokens` 结束时按继续轮处理（同会话或新会话交接）。不把“上下文满了”当成任务失败。
4. **轮次/步数上限**：DSH goal 轮次（若任务执行使用 DSH goal 续跑）与本插件 `continuationRound` 分开计数；用尽前自动续跑，用尽后 `waitingForHuman`，并给出“继续执行”按钮（可以重置一部分预算）。
5. **幂等**：每个 Run/Attempt 有稳定 id；续跑提示先要求核对已有改动/DoD。合并、验收、删除等最终副作用不从续跑中自动重放（必须由人操作或明确的幂等命令）。
6. **不重放已完成**：续跑前先读取 DoD、评论、分支状态与最后报告；若剩余工作为空，直接结束 Run 并让任务进入 `in_review`，不额外消耗轮次。

#### 4.10.4 宿主重启、热重载与看门狗

- **启动/热重载对账**：扫描 `outcome=running` 的 Run。DSH 热重载后若原 agent 仍在：采用并重新挂观察者（沿用 dsh-taskboard 的 adopt 思路）；真实进程重启后无存活 agent：标 `interrupted`，按 `autoResume` 与预算续跑/重排；任务不永久卡在 `in_progress`。
- **租约与心跳**：宿主实例 id + 启动代号 + 会话 id + 周期心跳（活动事件即心跳）。`ownerInstanceId` 与账本 `version` 的 CAS 防两个宿主同时派发；过期租约回收前再查一次 agent/会话是否存活。
- **看门狗**：无活动超过可配置阈值（只警告，不自动杀掉正在思考的会话；真正判定中断需租约过期/宿主已换代），或 `nextRetryAt` 到期自动重试。
- **浏览器关闭**：调度与监督全在 host，不受浏览器关闭影响；重启后从账本恢复。
- **与 DSH `session-auto-resume` 的仲裁**：若该原生可选插件也开启，必须先确认它不会和本插件同时继续同一执行会话（用会话标记/租约/开关仲裁）；同一 Run 只允许一个续跑者。
- **优雅停机**：收到停止信号时把运行中的 Run 写成 `interrupted`（保留恢复信息），而非 `failed`；显式用户取消仍是 `canceled`，不自动恢复。

#### 4.10.5 串行 / 并行执行编排

- **依赖（DAG）**：沿用 `blockedBy`（同项目、拒绝环/自引用/跨项目）；前置达到门禁即满足（默认 `in_review` 或 `done`，可由看板设置选 `done` 严格门禁；`canceled`/未验收归档不满足）。这是通用、可组合的“先后顺序”。
- **执行组（ExecutionGroup）**：用于表达“这一批任务按顺序串行 / 同时并行”。持久字段：
  `{ id, title, policy: "serial" | "parallel", taskIds: string[], maxConcurrency?, gateOn?: "in_review" | "done", onFailure: "halt" | "continue", paused: boolean, createdAt, updatedAt }`
  - `serial`：按 `taskIds` 顺序，只有前一个任务达到 `gateOn` 后下一个才可派发；默认 `gateOn = in_review`（与人验收并行推进，不阻塞流水线），也可选择 `done` 等人工验收；
  - `parallel`：组内所有已达依赖门的任务可同时派发，受 `maxConcurrency`、全局并发、配置的项目/模型上限约束；
  - `onFailure`：`halt`（默认）停止后续派发并在看板标红；`continue` 继续独立任务。重试属于同一 Run，不改变组的顺序；
  - `paused`：暂停组（不派发新的；已在跑的按用户选择继续或停止）；取消组会取消排队任务并可停止运行中的 Run；
  - 组状态（progress/blocked 原因）进账本并可被 UI/API 读取；删除任务时从组中移除并提示。
- **触发**：看板多选 → “串行执行…”/“并行执行…”；或从模板/任务依赖生成。任务本来在 `blockedBy` 的，仍同时受 DAG 约束。
- **调度**：全局并发上限（沿用 dsh-taskboard 默认 3，可配）；组内 `maxConcurrency`（并行默认 2，可配）；优先级 + FIFO + 公平性；每项目可设上限（默认：未隔离的写任务同一工作区只并发 1 个，防止互相改文件冲突）。并行写任务推荐 worktree 隔离，不隔离时看板要给出警告。
- **状态联动**：依赖未满足/组暂停/前置等待人工 → `blocked` 原因（可读）；任务到达 `waitingForHuman` 或 `blocked` 时，串行组等待并显示原因，不越过；用户可解除或跳过（记录审计）。
- **与定时**：组策略只决定“何时/多并发地派发”，不改变 cron/一次性定时语义；定时到点的任务若组不允许（前一任务未过门），记录跳过原因，按既有错窗规则处理。

#### 4.10.6 可观测性与人工接管

- 任务详情展示：本次/历史 Run 的 Attempt 列表、开始/结束时间、结束原因、错误分类（脱敏）、`nextRetryAt`、已用 continuation 轮次、租约持有者、关联会话链接、Checkpoint 摘要；
- 看板卡片/悬浮入口显示运行徽标（如 `重试中 2/3 · 14:02`、`等待人工：需配置 API Key`）；
- “待处理”视图汇总 `waitingForHuman`、超过重试上限、租约丢失、组阻塞等原因，并提供「立即重试」「继续执行」「重置重试预算」「打开会话」「取消」「释放租约」；
- 系统评论记录每次重试/续跑/交接/升级，含原因但不含凭据；
- 所有默认阈值、退避表、并发上限在设置里可见可改；超出权限或预算时明确提示，不静默继续。

> 这些设计直接回应本轮反馈：网络/限流/超时不会让任务消失；轮次/上下文上限会自动“继续轮”，有预算与上限；宿主重启/热重载有租约、对账与 adopt；会话中断有检查点与交接包；任务可以按明确策略串行或并行，并受统一并发/依赖/失败策略约束。

### 4.11 文档站：VitePress + GitHub Pages（v0.2 新增）

**定位**：`dsh-kanban-master` 的公开门面与使用文档，独立于根 README（快速概览）和本设计文档（内部决策）。**站点内容重新设计**：不沿用 Super Kanban / dsh-taskboard 既有站点的文案、信息架构、截图或页面结构；先出内容模型与页面地图，经确认后再写文案与做视觉。

**技术/部署**：
- VitePress（独立 `site/` 包，不进入插件 npm tarball）；`npm run docs:dev / docs:build / docs:preview`。
- GitHub Actions 构建并部署 GitHub Pages（`actions/configure-pages` → `upload-pages-artifact` → `deploy-pages`），只在 `main` 通过检查后部署；
- 站点地址 `https://maxid.github.io/dsh-kanban-master/`，VitePress `base: '/dsh-kanban-master/'`；支持以后切自定义域名；
- 中英双语（默认简体中文 + English，locale 路由/切换、hreflang、canonical）；本地搜索（VitePress local search 或 minisearch）；sitemap、robots.txt、404、Open Graph 图、favicon；自定义主题与品牌 tokens（与产品 UI 对齐），暗色模式；
- 静态资源（截图/图形）压缩、懒加载、带替代文本；不使用真实用户数据。

**内容架构（新设计，页面名示例，待内容评审）**

| 区域 | 页面（示例） | 目的 |
| --- | --- | --- |
| 首页 | `/`（新 hero） | 一句话价值：“把会话洞察、任务编排与 agent 执行放进同一块看板”；三支柱（观察 · 执行 · 可靠编排）；新的产品截图；安装 CTA；特性入口 |
| 开始 | `/guide/install`、`/guide/quickstart`、`/guide/concepts` | 从安装到第一个可执行任务；任务 / Run / 执行组 / 验收 / 预算等新概念 |
| 能力 | `/features/insights`、`/features/execution`、`/features/orchestration`、`/features/reliability`、`/features/ui` | 每页围绕一个场景与结果，不按旧功能清单堆砌 |
| 进阶 | `/guide/orchestration`（串行/并行/依赖）、`/guide/isolation`、`/guide/recovery`、`/guide/ai` | 怎样稳定推进：预算、重试、续跑、人工升级 |
| 参考 | `/reference/tools`、`/reference/api`、`/reference/config`、`/reference/compat` | 10 个工具、API/SSE、设置项、DSH/Node 兼容表 |
| 迁移 | `/migrate/from-super-kanban`、`/migrate/from-dsh-taskboard`、`/migrate/rollback` | 双账本迁移、数据位置、回滚 |
| 项目 | `/changelog`、`/roadmap`、`/contributing`、`/license` | 版本记录、路线图、贡献指南、MIT 与第三方声明 |

**内容/视觉原则**：
1. 新叙事：一套产品（观察 + 执行 + 可靠编排），不是两个旧看板的拼接；
2. 每页按“场景 → 操作 → 结果/证据”组织，可复制代码块、正确的最新版本安装命令；
3. 新截图全部来自统一 UI 的合成演示数据（浅色/深色、窄屏）；新插图/状态机/可靠性时间线；
4. 新首页与视觉风格不复用旧站页面与文案；保留清晰 CTA（GitHub、安装、迁移）；
5. 文档改动与功能 PR 同步；构建、内部链接与锚点检查进 CI；失败阻断部署；
6. 可访问性（标题层级、焦点、alt、对比度）、移动端与性能（Lighthouse 目标在 M4 验收时记录）。

**质量门**：`docs:build` 成功、内部/外部链接检查、双语页面与导航同步、无敏感数据、GitHub Pages 实际部署可访问、首页在移动端与暗色模式可用。

---

## 5. 分期路线（摘要）

> 完整的任务 ID、依赖、验收标准见配套《任务规范清单》。规模 S/M/L 是相对估计（S ≈ 0.5 个 agent 工作单元，M ≈ 1，L 需拆分）。

| 里程碑 | 目标 | 关键产出 | 退出标准 |
| --- | --- | --- | --- |
| M0 准备 | 决策冻结、工程骨架、schema 与迁移夹具 | 仓库/CI/许可、ADR、schema v3、fixtures | 设计确认；CI 跑通基线；schema 评审通过 |
| M1 止血 | 不重复建卡、入口可区分、互链；不改变主模型 | SK 扫描排除 TB 执行会话；互链；说明 | 真实宿主下验证；重复不再增长；既有测试全绿 |
| M2 统一核心 | 单账本 + schema v3 + 迁移 + 统一 API/工具 | 统一账本存储、迁移工具、工具重接、观察适配器 | 双账本迁移 dry-run & 回滚成功；工具协议测试通过 |
| M3 合流 | 执行器/调度/隔离/可靠性 + 统一 UI/多形态 | 统一任务中心与执行闭环；INT-311–315 | taskboard 旧核心场景 + SK 主要场景全过；故障注入与恢复演练通过 |
| M4 收口 | 外部同步、回归、退场、文档站与发布 | 外部同步、旧插件退场流程、VitePress 站点、发布 | 全量测试 + 真实 DSH 验证；站点上线；用户验收 |

> **文档站轨道（DOC-01–05）**：可与 M2/M3 并行，最迟在 M4 前完成上线；不进入插件 npm 包。**可靠性任务 INT-311–315 在 M3 内完成。**

---

## 6. 验证与验收策略

- **迁移**：用两套账本的真实结构造合成夹具；验证 dry-run、幂等、回滚、未知版本保护；迁移前后逐字段 diff 报告。
- **单元与契约测试**：保留并迁移 Super Kanban 的 1,115 项 Node 测试、dsh-taskboard 的 728 个用例的思路，重点覆盖状态机/`done` 协议闸/并发/工具/扫描。
- **浏览器**：保留 Super Kanban 的 56 组 Chrome 工作流，并补充执行/验收/合并/迁移向导的浏览器场景。
- **真实宿主**：在隔离 `DSH_HOME` 的 DSH 0.3.0-rc.4 上加载，验证插件加载、看板读取、扫描、任务执行、报告验收、迁移与回滚。
- **回归与性能**：1,000 任务看板基准、并发写冲突、长时间扫描/取消/重启恢复。
- **可靠性**：故障注入（网络断开/超时/429/5xx、上下文满、轮次上限、宿主重启/热重载、租约冲突、并发重复派发）与恢复演练；要求任务不丢、不无限重试、不重放已完成（INT-315）。
- **文档站**：`docs:build`、内部链接/锚点、双语一致性、GitHub Pages 实际可访问、移动端/暗色/可访问性与内容评审（DOC-01–05）。
- **验收权**：每个任务按 DoD 验收；最终 `done` 由你确认。

---

## 7. 确认后如何自动执行

1. 把《任务规范清单》按依赖创建为 **dsh-taskboard** 的任务卡，项目 = 当前 `default-workspace`（或确认后指定的项目/新仓库工作区），并写入 `blockedBy` 依赖、DoD 清单、优先级；
2. 以 agent 会话按 `taskboard_*` 协议执行：先读卡 → 认领 → 实施 → 自验 → 提交执行报告与评论 → 移入 `in_review`；
3. **`done` 只留给你**；每个里程碑结束给你一份汇总与证据链接；
4. 你只看 `in_review` 的任务做验收；未通过则退回并给原因，下一轮 agent 先读评论。
5. **串行/并行**：按 `blockedBy` 形成依赖图；阶段前序用串行组，互不依赖的任务用并行组（默认组内并发 2，全局并发看板可配）。串行门禁默认 `in_review`（需要人工验收后再放行可改为 `done`）。
6. **中断后的继续**：在可靠性特性落地前，研发以任务卡/评论/DoD/执行报告为跨会话状态；恢复时先读卡再继续，不依赖单次会话记忆。产品实现后的自动重试/续跑/租约/交接见 §4.10。

---

## 8. 待你确认的决策

| 编号 | 决策 | 推荐默认 | 备选 |
| --- | --- | --- | --- |
| D1 | 目标仓库与产品归属 | ✅ 已确认：`maxid/dsh-kanban-master`（已建仓，main，MIT）；旧两仓库保留 | — |
| D2 | 统一任务核心的基座 | **dsh-taskboard 的账本/状态机/执行器 + Super Kanban 的观察与 UI** | 反过来以 Super Kanban 为底，移植 TB 的执行器 |
| D3 | 统一状态语义 | 7 状态 + `blocked` 标记；`done` 仅人；SK 的 AI `done` → `in_review`；urgency→P0–P3 按第 4.2 节映射 | 保留 SK 的 4 状态 + 另加执行字段（会破坏 TB 的验收闸，不建议） |
| D4 | 历史数据与旧插件 | 双账本全量迁移；不自动按标题合并；保留原 ID 与只读备份；验证后旧插件退场 | 只迁移一边；或全新开始不迁移 |
| D5 | 交付节奏 | 先做 M0→M1 并向你汇报，再做 M2→M3→M4；每个里程碑结束验收 | 一次性完成全部里程碑后再验收 |
| D6 | 首版范围 | M4 之前不承诺外部同步（Jira/禅道/TAPD）的等价能力；先把核心闭环做完（能否保留取决于 D2 的实现方式） | 首版即要求全部 TB 特性回归 |
| D7 | 文档站范围 | 中英双语（默认简体中文）；VitePress 自建主题 + 内容重写；部署 `https://maxid.github.io/dsh-kanban-master/`；不沿用旧站文案/截图 | 仅中文；自定义域名；或等全部功能完成后再做站点 |

D1 与许可证（MIT）已确认。其余决策若不想逐项回答，**默认按推荐项执行**；回复“按推荐方案执行”即可，我会先做 M0/M1 并汇报。

---

## 9. 风险与缓解

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 范围爆炸 | 两个产品合计约 5.6 万行、能力面很广 | M0–M4 分阶段；每阶段可独立验收；非目标明确；先交付单一闭环 |
| 数据丢失 / 重复 | 双账本迁移、ID 冲突、迁移中断、错误合并 | dry-run、备份、幂等、回滚、不自动合并重复；真实夹具演练 |
| 语义错配 | SK 的 done/blocked/priority 与 TB 不同 | 第 4.2/4.3 节先定语义并写测试；保留 legacy 字段 |
| 并发写冲突 | UI 乐观更新、调度器、外部同步同时写 | 单写入者（Ledger）、`ifVersion` + revision、409 重读；禁止双写 |
| 上游分叉 | 两项目都在快速迭代（TB 295 commits，SK 106 commits） | 明确 fork 基线；用适配层/移植清单；定期同步上游；PR 化变更 |
| 许可证 | 项目为 MIT，但含有 Apache-2.0 的 dsh-taskboard 代码 | 保留 Apache LICENSE/NOTICE/署名与被修改文件标记；`THIRD_PARTY_NOTICES.md`；发布前审阅 |
| DSH API 变化 | 0.3.0 系列仍在快速迭代 | 跟紧 upgrade guide；engines 精确声明；隔离真实宿主回归 |
| 性能回退 | 统一后任务更多、UI 更大 | 保留 SK 增量缓存/索引；基准；分页与懒加载 |
| 用户习惯迁移 | 两套看板的使用习惯不同 | 保留旧入口跳转、迁移向导、帮助文档、回滚 |
| 执行中断/重放 | 网络、限流、轮次上限、宿主重启、租约回收可能造成重复或丢失 | 持久化 Run/Attempt/Lease/Checkpoint；分层重试与上限；幂等与 CAS；故障注入演练（INT-311–315） |
| 重复恢复 | DSH `session-auto-resume` 与本插件可能同时继续同一会话 | 以会话标记/租约/开关仲裁，同一 Run 只允许一个续跑者；集成测试覆盖 |
| 文档站漂移 | 站点文案/截图与实现不一致或照搬旧站 | 页面与功能 PR 同步；DOC 任务有内容评审；CI link/build 检查 |

---

## 附录 A：这次分析用到的证据

- 两个仓库的源码、README、协议/契约文档；`git log`/测试统计；
- 当前 `desktop` profile 的 `package.json`：同时列出 `dsh-super-kanban` 与 `dsh-taskboard` 两个 bundle；
- `~/.dsh/storages/super-kanban/state.json` 与 `~/.dsh/dsh-taskboard.json` 的只读统计（2026-12-20 14:25 左右）：
  - 10 张 SK 任务 / 47 张 TB 任务；共享会话引用 5 个；5 张 SK 任务的 `primarySessionId` 属于 TB 执行会话；
  - 标题归一化完全重复 2 张（下界）；
  - `autoScan: true`、`syncExternalSessions: false`。
- 源码中的面板注册：两者 `sidebar.panellist` 的 label 均为「任务看板」，id 与 order 不同（`super-kanban`/2、`dsh-taskboard`/10）。

## 附录 B：参考链接

- [maxid/dsh-super-kanban](https://github.com/maxid/dsh-super-kanban) · [上游](https://github.com/topmindspace/dsh-super-kanban) · [PR #31（rc.4 适配）](https://github.com/topmindspace/dsh-super-kanban/pull/31)
- [maxid/dsh-taskboard](https://github.com/maxid/dsh-taskboard) · [上游](https://github.com/cloader/dsh-taskboard)
- [maxid/dsh-kanban-master](https://github.com/maxid/dsh-kanban-master)（统一产品仓库，已建）
- 配套：[整合任务规范清单](./2026-12-20-super-kanban-taskboard-task-specs.md)
