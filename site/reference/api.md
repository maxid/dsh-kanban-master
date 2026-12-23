# API 参考

从已有的 DSH 所有者会话访问同源接口。要列出待办，用 `GET /kanban-master/api/tasks?status=todo`；如果还需要设置、扫描状态和执行组，读取完整快照。

## 读取和订阅

| 路由 | 说明 |
| --- | --- |
| `GET /kanban-master/api/health` | `{ok:true,revision}` |
| `GET /kanban-master/api/state` | 账本、版本及 `dependencyBlocks`（按任务列出的未满足前置条件，与 `task.blocked` 手动标记分开） |
| `GET /kanban-master/api/workspaces` | 宿主工作区列表 |
| `GET /kanban-master/api/tasks` | 可按 `status`/`workspaceId` 过滤；带 `limit`（1..500）/`cursor` 时返回分页响应 `{tasks,total,nextCursor}`，否则保持旧的全量 `{tasks}` 响应 |
| `GET /kanban-master/api/tasks/:id` | 单个任务 |
| `GET /kanban-master/api/changes?since=<revision>` | 增量变更：`{resync,tasks,deleted,dependencyBlocks}`；`resync:true` 时回退读取 `/state` |
| `GET /kanban-master/api/events` | SSE：`hello`/`snapshot`/`change`，`id: revision`，支持 `Last-Event-ID`/`?since=`；`change` 后可带旧 revision 调用 `/changes?since=` 增量更新 |
| `POST /kanban-master/api/command` | `{op,payload}` → `{ok,data,revision}` |

## 命令示例

向 `/kanban-master/api/command` 发送 JSON。将示例 ID 换成实际工作区 ID。预览不会启动任务。

```json
{ "op": "group.preview", "payload": { "workspaceId": "demo-workspace" } }
```

- **任务**：`task.create`、`task.update`、`task.move`、`task.accept`、`task.reject`、`task.delete`、`task.restore`。修改已有卡片时按命令要求传入其 `ifVersion`。版本冲突时先重新读取。
- **运行**：`execution.start`、`execution.stop`、`execution.retry`、`execution.resume`。执行组使用 `group.create`、`group.update` 和 `group.cancel`。规划不等于派发，详见[确认范围](../guide/execution)。
- **进行中自动执行**：用 `progress.preview` 预览工作区，再用 `progress.update` 传入 `workspaceId`、`policy`（`serial` / `parallel`）和有序的 `confirmed`（`id`、`version` 数组）。`manual` 暂停自动队列。
- **扫描和设置**：`observation.scan.start`、`observation.scan.cancel`、`settings.get`、[`settings.update`](./settings)。

兼容接口 `/super-kanban/api/state` 和 `/dsh-taskboard/state` 只读，非 GET 请求返回 405。

## 导入、导出与备份

- `GET /kanban-master/api/export?format=json` 下载 Kanban Master 台账。`format=csv` 只用于导出任务摘要。
- `POST /kanban-master/api/import/preview` 接收 `{input, mode}`。`input` 是本插件导出的 JSON 或 v3 台账备份，`mode` 为 `merge` 或 `replace`。检查 `preview.ok` 和 `preview.removedCount`，不能仅凭 HTTP 200 判断文件有效。
- `POST /kanban-master/api/import/apply` 使用同一请求体，重新校验后写入。不支持的格式返回 400。
- 通过 `/kanban-master/api/command` 调用 `backup.list` 获取备份列表（兼容 `.bak.json` 与 SQLite `.bak.sqlite`），`backup.restore` 使用 `{file}` [恢复整个台账](../guide/backups)。
