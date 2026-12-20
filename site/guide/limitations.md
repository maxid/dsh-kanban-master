# 已知限制

**状态：开发中，未达到可发布标准。** 2026-12-20 的 M4 发布就绪报告结论是“不可发布”。主要缺口：

- 真实 DSH agent ExecutionBackend 尚未接入 ExecutionEngine / index.ts；真实宿主完整闭环未验证。
- RunSupervisor/retry/checkpoint/execution-group 未接入 Engine 派发；执行组无 UI/API；lease/retry 不自动运行。
- INT-309 审批、便签、快聊、续做草稿未迁入；i18n/深色 a11y 自动检查、设置 UI 未完成。
- 外部同步（Jira/禅道/TAPD）未迁入；模板、二进制附件、健康诊断、设置导入导出、CSV 导入未做。
- 真实宿主中断恢复演练、真实旧插件卸载验证未做；DOC-03~05 未做。
- 生产使用前请等待用户验收。

完整列表：[M4-RELEASE-READINESS.md](https://github.com/maxid/dsh-kanban-master/blob/main/docs/M4-RELEASE-READINESS.md)。
