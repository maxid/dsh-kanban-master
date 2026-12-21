# API 参考

`task-center` owner-only HTTP API（全部需 owner 会话）：

| 路由 | 说明 |
| --- | --- |
| `GET /kanban-master/api/health` | `{ok:true,revision}` |
| `GET /kanban-master/api/state` | `{ok,revision,ledger}` |
| `GET /kanban-master/api/tasks` | 可按 `status`/`workspaceId` 过滤 |
| `GET /kanban-master/api/tasks/:id` | 单个任务 |
| `GET /kanban-master/api/events` | SSE：`hello`/`snapshot`/`change`，`id: revision`，支持 `Last-Event-ID`/`?since=` |
| `POST /kanban-master/api/command` | `{op,payload}` → `{ok,data,revision}` |

常用 ops：`task.create/update/move/claim/comment_add/checklist/accept/reject/release/delete`、`execution.start/stop/retry/resume`、`settings.get/update`、`observation.scan.start/cancel`、`task.retry.*`(规划中)。
旧前缀 `/super-kanban/api/state`、`/dsh-taskboard/state`：只读 200；非 GET 405 `read-only-compat`。完整契约见仓库 `docs/CONTRACT.md`。
