# Kanban Master

简体中文 · [English](./README.en.md)

DeepSeek Harness 的统一任务中心：把会话洞察、任务编排、Agent 执行与人工验收放进同一块看板。

> 当前版本：v0.3.0（未发布 npm）；真实模型端到端成功路径仍需在本机 DSH 验收。

📖 **完整文档**：<https://maxid.github.io/dsh-kanban-master/>（[English](https://maxid.github.io/dsh-kanban-master/en/)）

![Kanban Master 任务看板](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/screenshots/ui-board-light.png)

*任务看板：待规划、待办、进行中、待验收、已完成五个泳道，以及阻塞泳道和任务卡片。更多视图见[视图导览](https://maxid.github.io/dsh-kanban-master/guide/screenshots)。*

## 功能特点

![目标型会话：Harness 推动目标完成，意外中断后在预算内自动重启原目标](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/diagrams/goal-recovery.zh.svg)

- **目标型会话（核心特色）**：启动任务即创建 Goal 会话，由 Harness 持续规划、执行与校验；意外中断时在预算内自动重启原目标（默认最多 3 次，沿用原会话），预算耗尽或需人工决策时转为等待人工，手动停止不自动续跑。
- **会话沉淀为任务**：扫描 DSH 会话，提取目标、证据与产出；增量扫描保留人工修改，默认规则研判，可选 AI 研判。
- **看板与多视图**：五列看板加九个视图，支持拖拽流转、依赖层级、评论、验收清单与执行报告。
- **Task v3 任务模型**：优先级、前置依赖门禁、阻塞与等待人工、定时、子任务、版本校验、历史与回收站。
- **Agent 执行**：一键执行，支持模型/预设/权限、worktree 与多仓库镜像隔离、Codex / Claude Code 子智能体委派。
- **自动调度**：按工作区自动串行/并行，或批量创建执行组；内置租约、启动对账、错误分类、退避重试与中断恢复。
- **人工验收闭环**：`done` 仅由用户确认；核对清单、改动与报告后通过，或写明原因退回重写。
- **本地优先与安全**：账本与执行记录保存在本机，HTTP API 仅 owner 可写，敏感信息脱敏，AI 默认关闭。
- **多入口与迁移**：全页面板、侧栏、悬浮入口、会话页头复用；支持导入导出、备份恢复与旧插件迁移。

## 使用流程

![使用流程：确认工作区 → 完成需求与设计 → Agent 生成任务与验收标准 → 串行或并行执行 → 人工验收](https://raw.githubusercontent.com/maxid/dsh-kanban-master/main/site/public/diagrams/workflow.zh.svg)

提示词示例、建卡工具用法与串行/并行选择建议见[使用流程](https://maxid.github.io/dsh-kanban-master/guide/workflow)。

## 文档

- **使用指南**：[安装插件](https://maxid.github.io/dsh-kanban-master/guide/installation) · [上手指南](https://maxid.github.io/dsh-kanban-master/guide/getting-started) · [任务与工作区](https://maxid.github.io/dsh-kanban-master/guide/concepts) · [执行与验收](https://maxid.github.io/dsh-kanban-master/guide/execution) · [导入与导出](https://maxid.github.io/dsh-kanban-master/guide/transfer) · [备份与恢复](https://maxid.github.io/dsh-kanban-master/guide/backups) · [视图导览](https://maxid.github.io/dsh-kanban-master/guide/screenshots)
- **参考**：[Agent 工具](https://maxid.github.io/dsh-kanban-master/reference/tools) · [HTTP API](https://maxid.github.io/dsh-kanban-master/reference/api) · [设置](https://maxid.github.io/dsh-kanban-master/reference/settings) · [安全](https://maxid.github.io/dsh-kanban-master/reference/security)
- **开发**：[架构](https://maxid.github.io/dsh-kanban-master/architecture) · [参与贡献](https://maxid.github.io/dsh-kanban-master/contributing) · 仓库内技术规格与设计见 [docs/README.md](./docs/README.md)

## 安装

在 DeepSeek Harness 打开「插件 → ＋ 添加插件」，粘贴下面的地址，确认来源和安装位置后点击「安装」：

```text
github:maxid/dsh-kanban-master
```

确认插件已启用并刷新页面，从侧栏打开「任务看板」。源码安装与首次试用见[安装文档](https://maxid.github.io/dsh-kanban-master/guide/installation)与[上手指南](https://maxid.github.io/dsh-kanban-master/guide/getting-started)。

## 环境要求

| 依赖 | 要求 |
| --- | --- |
| DeepSeek Harness | `^0.3.0-rc.4 \|\| ^0.4.0-rc.1`（已验证至 0.4.0-rc.2 的工作区环境接口） |
| Node.js | `>=22.19.0`（DSH 宿主内置 Node 24，插件随宿主运行；本地开发与测试支持 Node 22 LTS 及以上） |

## 本地开发

```bash
npm install
npm run build
npm test
npm run bench:ledger          # 1,000 任务 JSON 兼容基准
npm run bench:ledger:sqlite   # 1k / 10k / 100k 任务 SQLite 基准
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
