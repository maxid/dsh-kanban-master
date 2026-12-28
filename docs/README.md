# Kanban Master 开发文档

面向开发与维护的内部规格、契约和设计记录。安装、操作说明、界面截图和 Agent 工具用法请查看文档站：<https://maxid.github.io/dsh-kanban-master/>。

## 核心规格与契约

| 文档 | 内容 |
| --- | --- |
| [CONTRACT.md](./CONTRACT.md) | Task Center HTTP / SSE / service 契约、命令与错误码、账本位置 |
| [TOOLS.md](./TOOLS.md) | 10 个 Agent 工具（`kanban_*` / `taskboard_*`）的参数、错误码与写入规则 |
| [OBSERVATION.md](./OBSERVATION.md) | 会话扫描、增量缓存、规则 / LLM 研判、去重、脱敏与人工修改保护 |
| [EXECUTION.md](./EXECUTION.md) | 执行引擎接口、队列、执行记录状态、停止 / 重试 / 续跑、子智能体 |
| [DSH-EXECUTION-BACKEND.md](./DSH-EXECUTION-BACKEND.md) | 真实 DSH Agent / Goal 后端接入、会话复用与命名、模型 / 权限、子智能体委派 |
| [DSH-0.4-COMPATIBILITY.md](./DSH-0.4-COMPATIBILITY.md) | DSH 0.4.0-rc.1 升级适配、兼容范围与隔离宿主验证记录 |
| [EXECUTION-GROUPS.md](./EXECUTION-GROUPS.md) | 执行组：串行 / 并行预览、确认、暂停、取消与恢复 |
| [SCHEDULER.md](./SCHEDULER.md) | 调度器：cron / 一次性运行时间、错窗跳过、周期策略 |
| [GATES.md](./GATES.md) | `blockedBy` 四类门禁与 `waitingForHuman` 人工等待 |
| [RETRY-POLICY.md](./RETRY-POLICY.md) | 错误分类、重试退避、轮次与预算上限 |
| [CHECKPOINT.md](./CHECKPOINT.md) | 断点续跑与上下文交接 |
| [RUN-SUPERVISOR.md](./RUN-SUPERVISOR.md) | 执行租约、心跳与启动对账 |
| [GIT-ISOLATION.md](./GIT-ISOLATION.md) | 单仓库 Git worktree 隔离、合并与清理 |
| [GIT-MIRROR.md](./GIT-MIRROR.md) | 多仓库镜像隔离与合并 |
| [UI.md](./UI.md) | 统一 UI 外壳、九个一级视图、详情抽屉与交互 |
| [MULTI-SURFACE.md](./MULTI-SURFACE.md) | 多形态入口：全页、侧栏、悬浮、会话页头 |
| [SETTINGS.md](./SETTINGS.md) | 统一设置默认值与消费端接线 |
| [ACCEPTANCE.md](./ACCEPTANCE.md) | 人工验收、退回、释放认领与执行动作 |
| [TRANSFER.md](./TRANSFER.md) | 导入导出、备份恢复与附件元数据 |
| [EXTERNAL-SYNC.md](./EXTERNAL-SYNC.md) | 旧外部同步配置兼容与同步核心（实验性） |

## 迁移与发布

- [MIGRATION-GUIDE.md](./MIGRATION-GUIDE.md)：从旧插件 `dsh-super-kanban` / `dsh-taskboard` 迁移的操作步骤。
- [MIGRATION.md](./MIGRATION.md)：双账本 → 统一 v3 账本的迁移器设计、dry-run / apply / rollback 与演练结果。
- [SQLITE-UPGRADE.md](./SQLITE-UPGRADE.md)：v0.1.0 JSON → v0.2.0 SQLite 自动迁移、备份格式、兼容窗口与回滚/导出命令。
- [SQLITE-BENCH.md](./SQLITE-BENCH.md)：1k / 10k / 100k 任务 SQLite 账本基准与验收记录。

## 设计与决策

- [整合设计说明书](./design/2026-12-20-super-kanban-taskboard-integration-design.md)：整体架构与职责边界。
- [整合任务规范清单](./design/2026-12-20-super-kanban-taskboard-task-specs.md)：任务拆分与验收清单。
- [Task v3 字段映射表](./design/task-v3-field-mapping.md)：两来源字段到统一模型的映射。
- [ADR-0001 统一任务模型 v3](./adr/0001-unified-task-v3.md)：状态与完成语义决策。
- [ADR-0002 JSON → SQLite 账本迁移](./adr/0002-sqlite-ledger-migration.md)：v0.2.0 存储升级方案与平滑升级约束。

## 归档与报告

- [archive/README.md](./archive/README.md)：历史里程碑报告、宿主验证、站点验收记录和旧版发布说明。
- `reports/`：历史验收报告附带的机器可读结果（Lighthouse、站点审计、可靠性演练、许可证摘要）。
