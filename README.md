# Kanban Master

简体中文 · [English](./README.en.md)

DeepSeek Harness 的统一任务中心：把会话洞察、任务编排、Agent 执行与人工验收放进同一块看板。

> 开发中（未发布、未打 tag）。当前源码已实现会话扫描与建卡、依赖与定时、单任务及执行组、自动串行/并行调度、退回重做和人工验收；真实模型的成功路径仍需按本机 DSH 验收。

📖 **完整文档**：<https://maxid.github.io/dsh-kanban-master/>（[English](https://maxid.github.io/dsh-kanban-master/en/)）

![Kanban Master 任务看板](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/screenshots/ui-board-light.png)

*任务看板：待规划、待办、进行中、待验收、已完成五个泳道，以及阻塞泳道和任务卡片。更多视图见[视图导览](https://maxid.github.io/dsh-kanban-master/guide/screenshots)。*

## 功能特点

**核心特色 · 目标型会话与中断自动重启**：任务启动时，看板会在独立的 DSH 会话中创建一个**目标（Goal）**，由 DeepSeek Harness 围绕目标持续规划、执行和校验，自动保障目标完成，而不是只发送一条一次性指令。如果任务因网络波动、限流或会话意外中断导致目标暂停，看板插件会检测到中断，并在重试预算内自动重新启动原目标（默认最多 3 次，沿用原执行会话；预算耗尽或需要人工决策时转为「等待人工」；手动停止的任务不会自动续跑）。

- **会话沉淀为任务**：扫描 DSH 会话（v4 JSONL / SQLite v3），提取目标、证据、产出和进度，保留来源会话供追溯。增量扫描跳过未变化会话并保护人工修改；默认本地规则研判，也可在设置中显式开启 AI 研判（预算、超时、失败时自动回退规则）。
- **看板与多视图**：五列看板（待规划 / 待办 / 进行中 / 待验收 / 已完成）加待处理、项目、列表、层级、时间线、日程、产出、维护共九个视图。支持拖拽流转、搜索筛选、排序、依赖层级、详情抽屉、评论、验收清单和执行报告。
- **清晰的任务模型**：统一 Task v3 账本，支持优先级（P0–P3）、前置依赖门禁、阻塞标记、等待人工、一次性与 cron 定时、子任务、锁定字段、历史与回收站；任何状态变更都带版本校验。
- **Agent 执行**：任务可由 DSH 会话认领或一键执行，支持模型优先级（任务 → 统一设置 → DSH 默认）、preset、权限预设、单仓库 worktree 与多仓库镜像隔离、任务级子智能体委派（Codex / Claude Code）。支持停止、重试、续跑与中断恢复，执行报告随任务留档。
- **自动调度**：按工作区开启「进行中 → 自动串行 / 自动并行」，或对一批待办创建执行组（串行 / 并行、并发上限、暂停 / 取消）。内置租约心跳、启动对账、错误分类与退避重试，中断最多自动恢复 3 次。
- **人工验收闭环**：`done` 仅由用户确认；可核对清单、改动文件、检查结果与风险后通过或退回重写，退回原因会进入下一次执行提示词。
- **本地优先与安全**：账本与执行记录保存在本机 `$DSH_HOME/dsh-kanban-master.json`，HTTP API 仅 owner 可写；评论、执行提示与观察结果做敏感信息脱敏，AI 能力默认关闭。
- **多入口与数据迁移**：同一套看板复用于全页面板、右侧栏、悬浮入口和会话页头；支持导入导出、台账备份恢复，以及从旧插件 `dsh-super-kanban` / `dsh-taskboard` 迁移。

## 使用流程

推荐按「先规划、再建卡、后执行、人工验收」推进：

1. **添加工作区**：在 DSH 中创建或打开项目工作区，并在看板「项目」中确认它已出现；旧数据指向本机不存在的工作区时，可合并到已有项目或指定本机目录新建。
2. **完成需求规格分析与设计**：在同一工作区的 DSH 会话中明确目标、范围、约束、模块拆分、技术方案和验收口径，把需求与设计文档保存到仓库中。
3. **让 Agent 生成任务清单与验收标准**：让 Agent 通过插件注册的 `kanban_*` 工具（`kanban_list` / `kanban_create` 等）创建任务，填写描述、执行提示词、可验证的验收清单（`checklist`）和前置依赖（`blockedBy`）；创建后在「看板 / 层级」核对。
4. **选择串行或并行执行**：一次性推进一批待办时使用「批量待办 → 串行执行 / 并行执行」；希望持续接收新卡时，将工作区「进行中」切换为「自动串行 / 自动并行」。依赖链优先串行，互不依赖的只读任务或独立 worktree 可并行。
5. **人工验收**：Agent 完成后提交执行报告，任务进入「待验收」；核对清单、改动文件和检查结果后验收通过或写明原因退回修改。`done` 仅由用户确认。

详细操作步骤、提示词示例和串行/并行选择建议见[使用流程](https://maxid.github.io/dsh-kanban-master/guide/workflow)。

## 文档

- **使用指南**：[安装插件](https://maxid.github.io/dsh-kanban-master/guide/installation) · [上手指南](https://maxid.github.io/dsh-kanban-master/guide/getting-started) · [任务与工作区](https://maxid.github.io/dsh-kanban-master/guide/concepts) · [执行与验收](https://maxid.github.io/dsh-kanban-master/guide/execution) · [导入与导出](https://maxid.github.io/dsh-kanban-master/guide/transfer) · [备份与恢复](https://maxid.github.io/dsh-kanban-master/guide/backups) · [视图导览](https://maxid.github.io/dsh-kanban-master/guide/screenshots)
- **参考**：[Agent 工具](https://maxid.github.io/dsh-kanban-master/reference/tools) · [HTTP API](https://maxid.github.io/dsh-kanban-master/reference/api) · [设置](https://maxid.github.io/dsh-kanban-master/reference/settings) · [安全](https://maxid.github.io/dsh-kanban-master/reference/security)
- **开发**：[架构](https://maxid.github.io/dsh-kanban-master/architecture) · [参与贡献](https://maxid.github.io/dsh-kanban-master/contributing) · 仓库内技术规格与设计见 [docs/README.md](./docs/README.md)

## 安装

在 DeepSeek Harness 打开「插件 → ＋ 添加插件」，粘贴下面的地址，确认来源和安装位置后点击「安装」：

```text
github:maxid/dsh-kanban-master
```

确认插件已启用，刷新页面后从侧栏打开「任务看板」。源码安装与验证方式见[安装文档](https://maxid.github.io/dsh-kanban-master/guide/installation)；首次试用建议使用独立测试工作区，按[上手指南](https://maxid.github.io/dsh-kanban-master/guide/getting-started)完成一遍只读任务的扫描、执行、验收与退回。

## 环境要求

| 依赖 | 要求 |
| --- | --- |
| DeepSeek Harness | `>=0.3.0-rc.4 <0.4.0-0` |
| Node.js | `>=22.19.0`（DSH 宿主内置 Node 24，插件随宿主运行；本地开发与测试支持 Node 22 LTS 及以上） |

## 本地开发

```bash
npm install
npm run build
npm test
npm run bench:ledger   # 1,000 任务账本基准
```

- `src/`：TypeScript 源码；host 入口为 `src/index.ts`。
- `lib/`：构建产物（已包含在 npm 包文件列表）。
- `schema/task-v3.schema.json`：Task v3 JSON Schema；`tests/` 使用 `node --test`，CI 在 `.github/workflows/ci.yml`。
- `client.js`：DSH 前端面板；`site/`：VitePress 文档站，开发与部署见 [site/README.md](./site/README.md)。

## 许可与上游归属

本仓库采用 **MIT**。整合基础来自：

- **dsh-taskboard** 0.10.6（Apache-2.0）——账本、状态机、执行与隔离语义的基座；
- **Super Kanban** 0.12.8（MIT）——会话观察、研判与 UI 能力的来源。

取自/改写自 dsh-taskboard 的文件保持 Apache-2.0 条款并保留署名，详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 与 [NOTICE](./NOTICE)。
