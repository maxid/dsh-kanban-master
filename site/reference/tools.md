# Agent 工具

在 DSH 会话中，本插件注册的工具使用 `kanban_` 前缀，以免和旧版 Taskboard 的 `taskboard_` 工具混淆。先读卡再修改，避免覆盖你刚在界面保存的内容。

## 常用顺序

1. `kanban_list` 按工作区和状态列出任务。用 `kanban_get` 读取完整详情、版本和清单项 ID。
2. `kanban_create` 创建任务；`kanban_update` 修改卡片。用 `kanban_move` 将待办认领到进行中。
3. `kanban_comments` 读取讨论，`kanban_comment_add` 追加说明。用 `kanban_checklist` 添加或勾选验收项。
4. `kanban_execution_report` 记录摘要、改动文件、检查结果和风险。把任务移到待验收，由用户决定是否通过。
5. 需要移除任务时，`kanban_delete` 会移入回收站。

## 常见返回

- `version_conflict`：重新读取任务，比较改动，再用最新的 `ifVersion` 提交。
- `dependency_blocked`：检查前置任务，不要跳过依赖。
- `forbidden`：检查任务归属和操作权限。Agent 不能将任务标为 `done`，勾完清单也不会触发验收。
