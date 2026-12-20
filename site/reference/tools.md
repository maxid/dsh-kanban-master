# 工具参考

插件注册 10 个 `taskboard_*` 工具（tool schema + 权限/门禁见 `docs/TOOLS.md`）：

`taskboard_list` · `taskboard_get` · `taskboard_create` · `taskboard_update` · `taskboard_move` · `taskboard_comment_add` · `taskboard_comments` · `taskboard_delete` · `taskboard_checklist` · `taskboard_execution_report`

- 状态迁移由状态机校验；agent 不能清空任务为 done。
- 依赖未满足返回 `dependency_blocked`；版本冲突返回 `version_conflict`。
- 观察扫描/LLM 建议必须保留锁定字段与来源审计。
