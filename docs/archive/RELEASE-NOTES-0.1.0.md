# dsh-kanban-master 0.1.0 — GitHub 技术预览

> **发布范围（INT-405）**：2026-12-20 用户明确批准「仅发布 GitHub tag / Release」，**未批准发布 npm**。发布页：<https://github.com/maxid/dsh-kanban-master/releases/tag/v0.1.0>；`dsh-kanban-master@0.1.0` 未发布到 npm。
>
> **状态：技术预览，请勿用于生产。** 本次发布明确接纳下列已知 P0/P1 缺口；生产就绪结论仍为“未达到”，见 [M4 发布就绪报告](https://github.com/maxid/dsh-kanban-master/blob/v0.1.0/docs/M4-RELEASE-READINESS.md)。用户确认的是带已知缺口的 GitHub 发布，不代表产品已生产可用。

## 版本 / 兼容性

- 版本：0.1.0（`package.json` / `package-lock.json` 与 tag `v0.1.0` 一致）。
- 发布产物：GitHub Release 附带的源码归档；npm 保持未发布。
- DSH 目标：`>=0.3.0-rc.4 <0.4.0-0`；隔离宿主验证基线为 0.3.0-rc.4（见 M0、M3 验证记录）。
- Node：`>=24.9.0`；本轮验证使用 v24.14.1。
- 主许可证 MIT；第三方声明见 `THIRD_PARTY_NOTICES.md`。

## 本版包含的主要能力与局限（见 CHANGELOG）

- Task v3 账本、域语义、双账本迁移；TaskCenter HTTP/SSE owner-only API、旧前缀只读兼容。
- `taskboard_*` 工具、观察引擎、迁移/回滚演练。
- ExecutionEngine、调度器、依赖门、Git worktree 隔离与多仓镜像；INT-316 已在 `ctx.agents` 注入时装配真实 DSH Agent backend。
- 统一 UI：看板/列表/待处理等视图、详情抽屉、验收/退回、执行按钮、侧栏/页头/悬浮入口、Chrome 工作流。
- 重试恢复补口：`task.retry_continue` 可重置重试/续跑预算并清除 `waitingForHuman`，详情抽屉提供“继续并重置预算”动作（不替代仍未接入派发层的 lease/retry/checkpoint 完整自动化）。
- Run supervisor lease 模型、checkpoint/handoff 计划、retry 策略、execution groups、可靠性故障演练脚本（多为纯模块，尚未接入派发）。
- settings 后端、导入/导出/CSV/附件 metadata 校验（部分）、外部同步配置兼容（部分）、迁移指南与兼容矩阵、VitePress 站点及资产。

## 迁移指南（从旧插件升级前必读）

- **完整步骤**：[MIGRATION-GUIDE.md](https://github.com/maxid/dsh-kanban-master/blob/v0.1.0/docs/MIGRATION-GUIDE.md)（仓库内链接：[docs/MIGRATION-GUIDE.md](../MIGRATION-GUIDE.md)）。
- **流程**：备份 `$DSH_HOME` → 只读 dry-run 预演 → apply → 在统一 UI/API 核验任务、清单、评论与迁移记录 → 停用旧插件。旧账本只读保留，兼容窗口至少一个版本；只保留一个写入方。
- **回滚**：`node scripts/migrate-v3.mjs rollback --yes --dsh-home "$DSH_HOME"` 恢复旧源文件、删除本次新建的统一账本并记录 `rolled-back`。apply 之后写入新账本的改动会丢失，回滚前先备份/导出。

## 已知限制（未完成项）

- 真实 DSH 0.3.0-rc.4 隔离宿主已加载插件、排队并走到真实 `ctx.agents.create` / `turn/end`，但环境没有可用的 provider adapter/凭据，模型调用失败；`execution.start → succeeded → in_review → done` 的真实宿主成功闭环尚未验证，中断恢复也未做真实故障注入。
- RunSupervisor/retry/checkpoint/group 尚未接入 ExecutionEngine 派发；lease/retry 不会自动运行，执行组无 UI/API。
- INT-309 的审批、便签、快聊、续做草稿与悬浮看板完整形态未迁；i18n、深色 a11y 自动检查、统一设置 UI 未完成。
- 外部同步（Jira/禅道/TAPD）无真实 provider/适配器；模板、二进制图片附件、健康诊断、设置导入导出、CSV 导入及导入导出 UI 未完成。
- 真实旧插件卸载后的迁移验证未完成；DOC-02~05 仅部分完成，GitHub Pages 线上部署未验收。
- 本版为带已知缺口的 GitHub 技术预览，**不发布 npm**，不承诺生产可用；请先阅读迁移指南与发布就绪报告。


> 注：以上是 v0.1.0 tag 的发布说明。0.1.0 之后 main 又加入了 INT-316–320 等补口（真实 ctx.agents 后端、lease/retry/checkpoint 接入、执行组与设置面板 UI、截图、Lighthouse、Lighthouse main landmark 修复、迁移独立性和真实宿主测试 backend 闭环）；这些不在 v0.1.0 归档里。当前 main 测试 142（141 pass /1 skip），但仍不宣称生产可用。
