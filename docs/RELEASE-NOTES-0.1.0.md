# dsh-kanban-master 0.1.0 — 草稿（未发版）

> **用户尚未确认发版**（INT-405 未做）。本文件只是发布说明草稿，不构成已发布版本；tag / npm / GitHub Release 均未创建。产品仍有已知缺口，详见 [M4-RELEASE-READINESS.md](./M4-RELEASE-READINESS.md)。

## 版本 / 兼容性

- 版本：0.1.0（package.json；未 tag）。
- DSH 目标：0.3.0-rc.4（见 M0 验证）；Node 24 验证。
- 主许可证 MIT；第三方声明见 THIRD_PARTY_NOTICES.md。

## 已完成的主要能力（见 CHANGELOG）

- Task v3 账本、域语义、双账本迁移；TaskCenter HTTP/SSE owner-only API、旧前缀只读兼容。
- taskboard_* 工具、观察引擎、迁移/回滚演练。
- ExecutionEngine（注入式 backend）、调度器、依赖门、Git worktree 隔离与多仓镜像。
- 统一 UI：看板/列表/待处理等 9 视图、详情抽屉、验收/退回、执行按钮、侧栏/页头/悬浮入口、Chrome 工作流。
- Run supervisor lease 模型、checkpoint/handoff 计划、retry 策略、execution groups、可靠性故障演练脚本。
- settings 后端、导入/导出/CSV/附件 metadata 校验、迁移指南与兼容矩阵、VitePress 站点骨架。

## 迁移

从 dsh-super-kanban / dsh-taskboard：先读 [MIGRATION-GUIDE.md](./MIGRATION-GUIDE.md)。备份 → dry-run → apply → 验证 → 停用旧插件；旧账本只读保留，兼容窗口至少一个版本。

## 回滚

`node scripts/migrate-v3.mjs rollback --yes --dsh-home "$DSH_HOME"`：恢复旧源文件、删除本次新建的统一账本、manifest rolled-back。apply 后的新账本改动会丢失，先备份/导出。

## 已知限制（未完成项）

- 真实 DSH agent backend 仍未接入 ExecutionEngine/index.ts；真实宿主执行与中断恢复闭环未验证。
- RunSupervisor/retry/checkpoint/group 多为纯模块，未接派发；执行组无 UI/API；lease/retry 未自动运行。
- INT-309 审批/便签/快聊/续做草稿未迁；i18n、深色 a11y 检查、设置 UI 未完成。
- 外部同步（Jira/禅道/TAPD）未迁；模板、二进制图片附件、健康诊断、设置导入导出、CSV 导入、导入导出 UI 未做。
- DOC-02~05 未做；站点仅有骨架。
- 真实旧插件卸载/停用验证、真实 DSH 0.3.0-rc.4 上的 M3 完整闭环未做。
- 本说明不承诺生产可用；请等待用户验收并补齐上述缺口。
