# 核心概念

- **Task v3 账本**：唯一真相 `$DSH_HOME/dsh-kanban-master.json`；所有任务带 `version`，写入用 `ifVersion` 校验；单写者串行事务。
- **状态**：`backlog → todo → in_progress → in_review → done`（另有 canceled / archived / 回收站）。`done` 只能由人类验收，agent 不能完成。
- **观察**：会话来源 → 本地规则/可选 AI → 任务建议；`completionBasis:"ai-suggestion"` 必须显示“待人工确认”。
- **执行**：ExecutionEngine 的可注入 backend + FIFO 队列；调度器支持 cron/runAt、错窗跳过与周期策略。
- **门禁**：`blockedBy` 前置任务、`waitingForHuman`（独立于 blocked）、agent/manual/scheduled/review 四类依赖门。
- **验收**：checklist 未勾时验收需 `confirmUnchecked`；退回原因进入下一轮执行提示。

来源：`docs/CONTRACT.md`、`docs/GATES.md`、`docs/EXECUTION.md`。
