# dsh-kanban-master

DeepSeek Harness 的统一任务中心：把会话洞察、任务编排、agent 执行与人工验收放进同一块看板。

> **开发中（未发布、未打 tag）**。当前源码支持个人工作区的会话扫描、建卡、依赖与定时、单任务和已确认执行组、退回重做与人工验收。真实模型的成功路径仍需用本机 DSH 验收；审批、快聊、附件、完整中英翻译等尚未与两个来源插件对齐。

## 安装

在 DeepSeek Harness 打开「插件 → ＋ 添加插件」，粘贴下面的地址，确认来源和安装位置后点击「安装」：

```text
github:maxid/dsh-kanban-master
```

确认插件已启用，刷新页面后从侧栏打开「任务看板」。需要修改或验证本地代码时，请改用[源码安装](./site/guide/installation.md)。

## 本地验收

使用 `link:` 插件时，先 `npm run build`，再重载 DSH 插件和看板页面。首次试用建议选择独立测试工作区：

1. 在「项目」中扫描该工作区，重复增量扫描，确认不会重复建卡。默认用本地规则；仅设置执行模型不会开启 AI 研判。
2. 新建一张**只读**待办，提示「只回复 OK，不修改文件」，添加一项验收清单。点击「立即执行」，核对关联会话、工作目录与模型。成功时应进入「待验收」，不能自动完成。
3. 退回并写明原因，重新执行后核对原因是否交给了模型。勾选清单并人工验收，再检查「维护」里的回收站恢复。
4. 如需测试批量执行，只在测试工作区创建两张有前置依赖的只读待办。核对列表再确认。**范围是整个所选工作区的可执行待办，不限于当前搜索结果。** [执行组说明](./docs/EXECUTION-GROUPS.md)

## 目标

- **观察**：从 DSH 会话自动提取任务目标、证据、产出与进度（来自 Super Kanban）；
- **执行**：任务可被 agent 认领/执行，支持模型、preset、权限、调度、worktree 隔离、子智能体（Codex / Claude Code）与依赖（来自 dsh-taskboard）；
- **自动执行**：在看板顶部按工作区选择「进行中 → 自动串行 / 自动并行」，核对后持续调度。新会话以任务标题命名，模型留空时继承看板或 DSH 默认模型。中断最多自动恢复 3 次，切回手动可暂停队列。只想执行一批待办时使用「批量待办」；
- **人工验收**：`done` 仅由人确认；DoD 清单、执行报告、评论与审计；
- **多入口**：全页、右侧栏、悬浮、会话页头与审批；中英双语；
- **文档站**：[导入与导出](./site/guide/transfer.md)、[备份与恢复](./site/guide/backups.md)、[九个视图的操作示例](./site/guide/screenshots.md)和开发参考。

## 设计与任务

- [整合设计说明书 v0.2](./docs/design/2026-12-20-super-kanban-taskboard-integration-design.md)
- [整合任务规范清单 v0.2](./docs/design/2026-12-20-super-kanban-taskboard-task-specs.md)
- [过渡期共存与迁移说明（M1）](./docs/COEXISTENCE.md)
- [第三方账本离线转换脚本（独立于看板导入功能）](./docs/MIGRATION.md)
- [Task Center HTTP / SSE / service 契约（INT-204）](./docs/CONTRACT.md)
- [kanban_* 工具契约（INT-205；与 dsh-taskboard 共存时 host 用 kanban_* 前缀）](./docs/TOOLS.md)
- [Observation 引擎说明（INT-206）](./docs/OBSERVATION.md)
- [Execution Engine（INT-301）](./docs/EXECUTION.md)
- [调度器说明（INT-302）](./docs/SCHEDULER.md)
- [依赖门禁与人工等待（INT-303）](./docs/GATES.md)
- [单仓库 Git 隔离（INT-304）](./docs/GIT-ISOLATION.md)
- [多仓库镜像隔离与合并（INT-305）](./docs/GIT-MIRROR.md)
- [统一 UI 外壳与视图（INT-306）](./docs/UI.md)
- [执行动作与验收 / 退回（INT-308）](./docs/ACCEPTANCE.md)
- [多形态入口（INT-309，部分）](./docs/MULTI-SURFACE.md)
- [统一设置（INT-310，部分）](./docs/SETTINGS.md)
- [Run lease / 启动对账（INT-311，部分）](./docs/RUN-SUPERVISOR.md)
- [断点续跑与上下文交接（INT-312，部分）](./docs/CHECKPOINT.md)
- [错误分类、重试退避、轮次上限（INT-313，部分）](./docs/RETRY-POLICY.md)
- [执行组：串行 / 并行编排（INT-314，部分）](./docs/EXECUTION-GROUPS.md)
- [M3 可靠性故障注入与恢复演练（INT-315，部分）](./docs/M3-RELIABILITY-DRILL.md)
- [导入导出与附件元数据](./docs/TRANSFER.md)
- [VitePress 文档站与部署说明（DOC-01/02/04）](./site/README.md)
- [真实 DSH Agent ExecutionBackend（INT-316）](./docs/DSH-EXECUTION-BACKEND.md)
- [外部同步兼容（INT-401，部分）](./docs/EXTERNAL-SYNC.md)
- [DOC-03 站点视觉资产（部分）](./docs/DOC-03-ASSETS.md)
- [DOC-05 站点验收记录（部分）](./docs/DOC-05-SITE-AUDIT.md)
- [M4 发布就绪报告（INT-404，部分）](./docs/M4-RELEASE-READINESS.md)
- [0.1.0 发布说明草稿（v0.1.0 tag 与 Release 已撤回，待稳定后再发布）](./docs/RELEASE-NOTES-0.1.0.md)
- [M2 迁移演练报告](./docs/design/m2-migration-rehearsal.md) · [隔离宿主验证](./docs/design/m2-host-validation.md) · [回归差异](./docs/design/m2-regression-report.md)

## 环境要求

| 依赖 | 要求 |
| --- | --- |
| DeepSeek Harness | `>=0.3.0-rc.4 <0.4.0-0` |
| Node.js | `>=24.9.0` |

## 开发

```bash
npm install
npm run build
npm test
npm run bench:ledger   # 1,000 任务账本基准
```

- `src/index.ts`：host 入口（挂载账本、Task Center API/SSE 路由并暴露 Cordis `taskCenter` 服务）。
- 构建产出在 `lib/`（已被 `package.json` 的 `files` 收录）。
- CI 在 `.github/workflows/ci.yml`：Node 24，`npm ci` → 构建 → 测试。

### 目录

| 路径 | 说明 |
| --- | --- |
| `src/` | TypeScript 源码（`index.ts` host 入口；`shared/task-v3.ts` / `task-domain.ts` / `ledger-v3.ts`；`host/ledger-store.ts`、`ledger-migration.ts`、`task-center.ts`、`task-center-http.ts`、`owner-auth.ts`） |
| `schema/task-v3.schema.json` | Task v3 的 JSON Schema（机器可读规范） |
| `examples/` | 两来源的 Task v3 校验样例 |
| `docs/adr/` | 架构决策记录（ADR-0001 统一任务模型） |
| `tests/` | `node --test` 测试 |
| `docs/design/` | 设计说明书与任务规范清单（随版本提交） |
| `cordis.patch.yml` | DSH bundle patch；把 `dsh-kanban-master` host 行插入 profile |
| `LICENSE` / `NOTICE` / `THIRD_PARTY_NOTICES.md` / `LICENSES/` | MIT 主许可与第三方归属说明 |

## 许可与上游归属

本仓库采用 **MIT**。整合基础来自：

- **dsh-taskboard** 0.10.6（Apache-2.0）——账本、状态机、执行与隔离语义的基座；
- **Super Kanban** 0.12.8（MIT）——会话观察、研判与 UI 能力的来源。

任何取自/改写自 dsh-taskboard 的文件保持 Apache-2.0 条款并保留署名；详情见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 与 [NOTICE](./NOTICE)。

## 回滚方式

- 先停止执行并导出本插件的独立台账，再从对应 DSH profile 移除 `dsh-kanban-master` 插件，重新加载窗口。移除插件不等于删除台账；
- 第三方插件 `dsh-taskboard` 与 `dsh-super-kanban` 及其数据不受影响；
- 需要彻底回到基线：删除本 checkout 或 `git revert` 对应提交；若已安装链接，先按上一步卸载。

> 导入或恢复后，进行中的执行组暂停，未完成的执行和待办中的定时配置需人工核对。普通重启仍会对账并继续已确认的调度。
